import type { Adapters, AdapterBase } from '../../../contracts/adapters';
import type { AIProvider, FailureAnalysisInput } from '../ai/provider';
import type { AiAssist } from '../ai/aiAssist';
import type {
  Assessment,
  AssessmentProgress,
  AssessmentStep,
  CategoryCounts,
  DefectSummary,
  FailureRecord,
  IntegrationStatus,
  JiraIssue,
  JiraMatch,
  ReleaseHealth,
  TestCase,
  TestResult,
  ValidationSummary,
} from '../../../contracts/domain';
import { canManuallyVerify, isManuallyVerified, isWaiverDeclined } from '../../../contracts/domain';
import { evaluatePolicy } from '../policy/engine';
import type { ReleasePolicy } from '../policy/policy';
import type { HistoryRecord, Store } from '../store/store';
import { newId } from '../util/ids';
import { round } from '../util/text';
import { computeFingerprint } from './fingerprint';
import { analyzeHistory } from './history';
import { correlateWithJira, matchClosedDefect, type CorrelationInput } from './jiraCorrelation';
import { notEligible, notRequired, revalidate } from './revalidation';
import { defectsOnly } from './scriptFixTicket';

export const PLATFORM_VERSION = '0.1.0';

export interface AssessmentDeps {
  adapters: Adapters;
  ai: AIProvider;
  policy: () => ReleasePolicy;
  store: Store;
  /** Optional AI ("Enable AI"): when on, Jira bugs worded differently are matched by meaning. */
  aiAssist?: AiAssist;
}

class IntegrationTracker {
  private readonly statuses = new Map<string, IntegrationStatus>();

  async check(a: AdapterBase): Promise<void> {
    try {
      const r = await a.healthCheck();
      this.statuses.set(a.adapter, { name: a.name, adapter: a.adapter, status: r.ok ? (r.degraded ? 'DEGRADED' : 'OK') : 'UNAVAILABLE', message: r.message ?? null });
    } catch (err) {
      this.statuses.set(a.adapter, { name: a.name, adapter: a.adapter, status: 'UNAVAILABLE', message: (err as Error).message });
    }
  }

  fail(a: AdapterBase, err: unknown, degradedOnly = false): void {
    const prev = this.statuses.get(a.adapter);
    if (prev?.status === 'UNAVAILABLE') return;
    this.statuses.set(a.adapter, { name: a.name, adapter: a.adapter, status: degradedOnly ? 'DEGRADED' : 'UNAVAILABLE', message: (err as Error).message ?? String(err) });
  }

  /** The message of a degraded integration (e.g. TestRail down, local copy used), else null. */
  degraded(a: AdapterBase): string | null {
    const st = this.statuses.get(a.adapter);
    return st?.status === 'DEGRADED' ? st.message : null;
  }

  isUp(a: AdapterBase): boolean {
    return this.statuses.get(a.adapter)?.status !== 'UNAVAILABLE';
  }

  list(): IntegrationStatus[] {
    return [...this.statuses.values()];
  }
}

function computeHealth(results: TestResult[]): ReleaseHealth {
  const count = (s: TestResult['status']) => results.filter((r) => r.status === s).length;
  const passed = count('passed');
  const skipped = count('skipped');
  const executed = results.length - skipped;
  return {
    total: results.length,
    passed,
    failed: count('failed'),
    broken: count('broken'),
    skipped,
    executed,
    passRate: executed ? round((passed / executed) * 100, 1) : 0,
  };
}

/** Runs the end-to-end triage pipeline for one automation execution and persists the assessment. */
export interface AssessOptions {
  /** Playwright MCP re-runs per eligible failure (the "Retry count for Playwright MCP" chosen at upload). */
  mcpAttempts?: number;
}

export class AssessmentService {
  private readonly running = new Map<string, Promise<Assessment>>();

  constructor(private readonly deps: AssessmentDeps) {}

  /**
   * Assesses an execution. `mcpAttempts` sets how many times Playwright MCP re-runs each eligible failure; without it, a
   * re-assessment keeps the count of the execution's previous assessment (e.g. the one chosen at upload), else the policy's.
   */
  assess(executionId: string, options: AssessOptions = {}): Promise<Assessment> {
    const inflight = this.running.get(executionId);
    if (inflight) return inflight;
    const now = new Date().toISOString();
    const progress: AssessmentProgress = {
      executionId, state: 'RUNNING', step: null, details: {}, startedAt: now, updatedAt: now, assessmentId: null, decision: null, error: null,
    };
    this.progressById.set(executionId, progress);
    if (this.progressById.size > 50) this.progressById.delete(this.progressById.keys().next().value!);
    const report = (step: AssessmentStep, detail?: string) => {
      progress.step = step;
      if (detail !== undefined) progress.details[step] = detail;
      progress.updatedAt = new Date().toISOString();
    };
    const p = this.run(executionId, report, options)
      .then((a) => {
        Object.assign(progress, { state: 'DONE', step: null, assessmentId: a.id, decision: a.decision.decision, updatedAt: new Date().toISOString() });
        return a;
      })
      .catch((err) => {
        Object.assign(progress, { state: 'FAILED', error: (err as Error).message, updatedAt: new Date().toISOString() });
        throw err;
      })
      .finally(() => this.running.delete(executionId));
    this.running.set(executionId, p);
    return p;
  }

  /** Live progress of the latest assessment run of this execution in this process (null if none). */
  progress(executionId: string): AssessmentProgress | null {
    return this.progressById.get(executionId) ?? null;
  }

  private readonly progressById = new Map<string, AssessmentProgress>();

  private async run(executionId: string, report: (step: AssessmentStep, detail?: string) => void, options: AssessOptions): Promise<Assessment> {
    const { adapters, ai, store } = this.deps;
    const policy = this.deps.policy();
    const mcpAttempts = options.mcpAttempts ?? this.previousAssessment(executionId)?.audit.mcpAttempts ?? policy.validation.attempts;
    const startedAt = new Date();
    const integrations = new IntegrationTracker();
    report('RESULTS', 'Reading the automation results and checking integrations…');
    await Promise.all([adapters.results, adapters.testCases, adapters.defects, adapters.revalidation].map((a) => integrations.check(a)));

    // FR-01: collect failures and evidence.
    const execution = await adapters.results.getExecution(executionId);
    const failedResults = execution.results.filter((r) => r.status === 'failed' || r.status === 'broken');
    const keys = [...new Set(failedResults.map((r) => r.testCaseKey).filter((k): k is string => !!k))];
    report('RESULTS', `${execution.results.length} test(s) read, ${failedResults.length} failed. Release ${execution.release}, ${execution.environment}.`);

    let testCases = new Map<string, TestCase>();
    report('TEST_CASES', `Fetching ${keys.length} test case(s) from ${adapters.testCases.name}…`);
    if (integrations.isUp(adapters.testCases)) {
      try {
        testCases = new Map((await adapters.testCases.getTestCases(keys)).map((tc) => [tc.key, tc]));
      } catch (err) {
        integrations.fail(adapters.testCases, err);
      }
    }
    report(
      'TEST_CASES',
      integrations.isUp(adapters.testCases)
        ? integrations.degraded(adapters.testCases)
          ? `${testCases.size} of ${keys.length} linked test case(s) found. ${integrations.degraded(adapters.testCases)}.`
          : `${testCases.size} of ${keys.length} linked test case(s) found in ${adapters.testCases.name}.`
        : `${adapters.testCases.name} unavailable; failures cannot be re-run through Playwright MCP.`,
    );
    report('DEFECTS', `Matching failure history and ${adapters.defects.name} defects…`);

    // FR-02: historical identification.
    const prepared = failedResults.map((r) => {
      const fingerprint = computeFingerprint(r.testCaseKey, r.errorMessage, r.stackTrace);
      const history = analyzeHistory(store, executionId, r.testCaseKey, fingerprint);
      return { result: r, testCase: r.testCaseKey ? testCases.get(r.testCaseKey) ?? null : null, fingerprint, history };
    });

    const jiraUp = () => integrations.isUp(adapters.defects);
    let historicalIssues = new Map<string, JiraIssue>();
    const linkedKeys = [...new Set(prepared.flatMap((p) => p.history.linkedJiraKeys))];
    if (linkedKeys.length && jiraUp()) {
      try {
        historicalIssues = new Map((await adapters.defects.getIssues(linkedKeys)).map((i) => [i.key, i]));
      } catch (err) {
        integrations.fail(adapters.defects, err);
      }
    }
    let candidates: JiraIssue[] = [];
    if (jiraUp()) {
      try {
        candidates = defectsOnly(await adapters.defects.searchIssues({ text: '', testCaseKey: null, components: [], openOnly: true }));
      } catch (err) {
        integrations.fail(adapters.defects, err);
      }
    }

    report(
      'DEFECTS',
      jiraUp()
        ? `${prepared.filter((p) => p.history.seenBefore).length} failure(s) seen in earlier runs; ${candidates.length} open defect(s) in ${adapters.defects.name} to match against.`
        : `${adapters.defects.name} unavailable; failures are matched against history only.`,
    );

    // Open defects for the second search (with the Playwright MCP re-run error): fetched again once, when first needed,
    // so bugs raised while the re-runs were going are included. Falls back to the first search's list.
    let freshCandidates: Promise<JiraIssue[]> | null = null;
    const rerunCandidates = () =>
      (freshCandidates ??= adapters.defects
        .searchIssues({ text: '', testCaseKey: null, components: [], openOnly: true })
        .then(defectsOnly)
        .catch((err) => {
          integrations.fail(adapters.defects, err, true);
          return candidates;
        }));

    // Closed (Done) bugs, fetched once when a new failure first needs them: a failure that matches one is that bug coming
    // back, so the dashboard offers to reopen it instead of only reporting a new bug.
    let closedIssues: Promise<JiraIssue[]> | null = null;
    const closedCandidates = () =>
      (closedIssues ??= adapters.defects
        .searchIssues({ text: '', testCaseKey: null, components: [], openOnly: false })
        .then((all) => defectsOnly(all).filter((i) => i.statusCategory === 'Done'))
        .catch((err) => {
          integrations.fail(adapters.defects, err, true);
          return [];
        }));

    // AI (when switched on and ready): a second chance for failures the word-based match leaves without a bug.
    const { matcher: aiMatcher, note: aiNote } = this.deps.aiAssist && jiraUp() ? await this.deps.aiAssist.forAssessment() : { matcher: null, note: null };
    const aiMatch = async (input: CorrelationInput, issues: JiraIssue[], extraErrors: string[] = []): Promise<JiraMatch | null> => {
      if (!aiMatcher) return null;
      try {
        return await aiMatcher.match(input, issues, extraErrors);
      } catch (err) {
        report('TRIAGE', `AI matching failed: ${(err as Error).message}`);
        return null;
      }
    };

    const failures: FailureRecord[] = [];
    let rerun = 0;
    let matchedOnRerun = 0;
    report('TRIAGE', aiNote ?? (prepared.length ? `Classifying ${prepared.length} failure(s)…` : 'No failures to triage.'));
    for (const [index, p] of prepared.entries()) {
      const r = p.result;
      const which = `${r.testCaseKey ?? r.name} (failure ${index + 1} of ${prepared.length})`;
      report('TRIAGE', `Classifying ${which}…`);
      const linked = p.history.linkedJiraKeys.map((k) => historicalIssues.get(k)).filter((i): i is JiraIssue => !!i);
      const openLinked = linked.filter((i) => i.statusCategory !== 'Done');
      const sevRank = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial'];
      openLinked.sort((a, b) => sevRank.indexOf(a.severity) - sevRank.indexOf(b.severity));

      const correlationInput: CorrelationInput = {
        testCaseKey: r.testCaseKey,
        testName: r.name,
        component: p.testCase?.component ?? r.labels.feature ?? 'Unknown',
        release: execution.release,
        errorMessage: r.errorMessage,
        testCase: p.testCase,
      };
      let category: FailureRecord['category'];
      let jira: FailureRecord['jira'] = null;
      let recurrence: FailureRecord['recurrence'] = p.history.seenBefore ? 'RECURRING' : 'NEW';
      if (openLinked.length) {
        category = 'KNOWN_OPEN_DEFECT';
        jira = {
          issue: openLinked[0],
          score: 1,
          method: 'HISTORICAL_LINK',
          reasons: [`Same failure previously linked to ${openLinked[0].key} in release ${p.history.lastSeenRelease}; defect still ${openLinked[0].status}`],
        };
      } else {
        if (linked.length) recurrence = 'REGRESSION_OF_RESOLVED';
        // FR-03: correlate with existing Jira defects.
        jira = correlateWithJira(correlationInput, candidates);
        if (!jira && aiMatcher) {
          report('TRIAGE', `${which}: asking the AI for a ${adapters.defects.name} bug with the same meaning…`);
          jira = await aiMatch(correlationInput, candidates);
        }
        // A failure that matches an open Jira defect is a known open defect, whether or not an earlier run linked it.
        category = jira ? 'KNOWN_OPEN_DEFECT' : 'NEW_NO_JIRA';
      }

      const analysisInput: FailureAnalysisInput = {
        testName: r.name,
        testCaseKey: r.testCaseKey,
        component: p.testCase?.component ?? r.labels.feature ?? 'Unknown',
        businessCritical: p.testCase?.businessCritical ?? false,
        errorMessage: r.errorMessage,
        stackTrace: r.stackTrace,
        scriptPath: p.testCase?.automationScript || r.scriptPath,
        testCase: p.testCase,
        history: p.history,
        jira,
        category,
      };
      // FR-04: AI analysis + Playwright MCP validation.
      const initial = await ai.classifyFailure(analysisInput);
      let validation;
      let refused: string | null = null;
      if (category !== 'NEW_NO_JIRA') {
        validation = notRequired(`Failure is tracked by Jira ${jira!.issue.key}; targeted re-execution not required.`);
      } else if (!policy.validation.enabled) {
        validation = notEligible('Playwright re-validation disabled by release policy.');
      } else if (!p.testCase) {
        validation = notEligible(
          integrations.isUp(adapters.testCases)
            ? `No ${adapters.testCases.name} test case mapped to this script.`
            : `${adapters.testCases.name} test case data unavailable.`,
        );
      } else if (!p.testCase.playwrightRevalidationApproved) {
        validation = notEligible(`Test case ${p.testCase.key} is not approved for automated Playwright MCP re-execution.`);
      } else if (!integrations.isUp(adapters.revalidation)) {
        validation = { eligible: true, status: 'INCONCLUSIVE' as const, attempts: [], summary: 'Playwright MCP unavailable; re-execution pending.' };
      } else if ((refused = adapters.revalidation.preflight?.(p.testCase, execution.environment) ?? null)) {
        // Wrong or missing environment URL: this failure is not re-run, and Playwright MCP stays available for the others.
        validation = { eligible: true, status: 'INCONCLUSIVE' as const, attempts: [], summary: `Not re-run in Playwright MCP: ${refused.replace(/\.$/, '')}.` };
        report('TRIAGE', `${which}: not re-run — ${refused}`);
      } else {
        rerun++;
        validation = await revalidate(
          adapters.revalidation,
          { executionId, testCase: p.testCase, errorMessage: r.errorMessage, stackTrace: r.stackTrace, originalSignature: p.fingerprint.signature, environment: execution.environment },
          {
            attempts: mcpAttempts,
            similarityThreshold: policy.validation.reproductionSimilarityThreshold,
            onAttempt: (attempt, total) => report('TRIAGE', `Re-running ${which} through Playwright MCP: attempt ${attempt} of ${total}…`),
          },
        );
        report('TRIAGE', `${which}: Playwright MCP re-run — ${validation.summary}`);
        const errored = validation.attempts.find((a) => a.status === 'error');
        if (errored) integrations.fail(adapters.revalidation, new Error(`Re-execution error for ${p.testCase.key}: ${errored.errorMessage}`), true);

        // Second Jira search, with the error(s) the Playwright MCP re-run produced: the re-run may fail with a different or
        // clearer error than the original run, or a matching bug may have been raised meanwhile.
        const rerunErrors = [...new Map(
          validation.attempts.filter((a) => a.status === 'failed' && a.errorMessage?.trim()).map((a) => [a.errorMessage!.trim(), a.attempt]),
        )];
        if (rerunErrors.length && jiraUp()) {
          report('TRIAGE', `${which}: searching ${adapters.defects.name} again with the Playwright MCP re-run error…`);
          const fresh = await rerunCandidates();
          let best: { match: JiraMatch; attempt: number } | null = null;
          for (const [errorMessage, attempt] of rerunErrors) {
            const match = correlateWithJira({ ...correlationInput, errorMessage }, fresh);
            if (match && (!best || match.score > best.match.score)) best = { match, attempt };
          }
          if (!best && aiMatcher) {
            const match = await aiMatch(correlationInput, fresh, rerunErrors.map(([e]) => e));
            if (match) best = { match, attempt: rerunErrors[0][1] };
          }
          if (best) {
            category = 'KNOWN_OPEN_DEFECT';
            jira = {
              ...best.match,
              reasons: [`Found by a second Jira search with the error from Playwright MCP re-run attempt ${best.attempt}`, ...best.match.reasons],
            };
            analysisInput.category = category;
            analysisInput.jira = jira;
            matchedOnRerun++;
          }
          report('TRIAGE', best ? `${which}: re-run error matches ${best.match.issue.key}.` : `${which}: no ${adapters.defects.name} defect matches the re-run error.`);
        }
      }
      const finalAnalysis = await ai.assessValidation({ failure: analysisInput, initial, validation });
      const waiver = jira ? store.findValidWaiver(jira.issue.key, execution.release, startedAt) : null;
      let closedDefect: JiraMatch | null = null;
      if (category === 'NEW_NO_JIRA' && jiraUp()) {
        const rerunErrors = validation.attempts.filter((x) => x.status === 'failed' && x.errorMessage?.trim()).map((x) => x.errorMessage!);
        closedDefect = matchClosedDefect(correlationInput, rerunErrors, linked, await closedCandidates(), p.history.lastSeenRelease);
        if (!closedDefect && aiMatcher) {
          const match = await aiMatch(correlationInput, await closedCandidates(), rerunErrors);
          closedDefect = match && { ...match, reasons: [...match.reasons, `Bug is ${match.issue.status}`] };
        }
        if (closedDefect) report('TRIAGE', `${which}: matches closed defect ${closedDefect.issue.key} (${closedDefect.issue.status}); it can be reopened.`);
      }

      failures.push({
        id: `${executionId}:${r.testCaseKey ?? r.resultId}`,
        resultId: r.resultId,
        testCaseKey: r.testCaseKey,
        testName: r.name,
        status: r.status,
        component: analysisInput.component,
        businessCritical: analysisInput.businessCritical,
        testPriority: p.testCase?.priority ?? null,
        testCase: p.testCase,
        scriptPath: analysisInput.scriptPath,
        errorMessage: r.errorMessage,
        stackTrace: r.stackTrace,
        attachments: r.attachments,
        fingerprint: p.fingerprint,
        category,
        recurrence,
        history: p.history,
        jira,
        waiver,
        closedDefect,
        initialAnalysis: initial,
        validation,
        finalAnalysis,
        releaseImpact: 'LOW',
        riskContribution: 0,
        potentialGenuineDefect: false,
      });
    }

    const reproduced = failures.filter((f) => f.validation.status === 'REPRODUCED' || f.validation.status === 'INTERMITTENT').length;
    report(
      'TRIAGE',
      `${failures.length} failure(s) triaged; ${rerun} re-run through Playwright MCP` +
        (rerun ? ` (${reproduced} reproduced, ${failures.filter((f) => f.validation.status === 'NOT_REPRODUCED').length} not reproduced).` : '.') +
        (matchedOnRerun ? ` ${matchedOnRerun} matched to an existing ${adapters.defects.name} defect by the re-run error.` : ''),
    );
    report('DECISION', `Applying ${policy.policy.name} v${policy.policy.version}…`);
    const health = computeHealth(execution.results);
    this.carryOverManualVerification(executionId, failures);
    const integrationList = integrations.list();
    // FR-07: deterministic decision.
    const evaluation = evaluatePolicy(policy, { release: execution.release, health, failures, integrations: integrationList });
    for (const f of failures) {
      Object.assign(f, evaluation.impacts[f.id]);
      f.potentialGenuineDefect = f.category === 'NEW_NO_JIRA' && f.finalAnalysis.classification === 'APPLICATION_DEFECT' && !isManuallyVerified(f);
    }
    const categoryCounts = this.countCategories(failures);
    const explanation = await ai.explainDecision({ execution, health, categoryCounts, decision: evaluation.decision });
    const completedAt = new Date();

    const { results: _results, ...executionSummary } = execution;
    const assessment: Assessment = {
      id: newId('asm'),
      createdAt: completedAt.toISOString(),
      execution: executionSummary,
      health,
      failures,
      categoryCounts,
      validationSummary: this.summarizeValidation(failures),
      defects: this.summarizeDefects(failures),
      decision: { ...evaluation.decision, explanation },
      integrations: integrationList,
      audit: {
        model: ai.info,
        policy: evaluation.decision.policy,
        platformVersion: PLATFORM_VERSION,
        analysisStartedAt: startedAt.toISOString(),
        analysisCompletedAt: completedAt.toISOString(),
        durationMs: completedAt.getTime() - startedAt.getTime(),
        mcpAttempts,
      },
    };
    store.saveAssessment(assessment);
    const failedRules = evaluation.decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId);
    report(
      'DECISION',
      `${evaluation.decision.decision.replace('_', '-')} — risk ${evaluation.decision.riskScore}/100; ` +
        (failedRules.length ? `failed rules: ${failedRules.join(', ')}.` : 'all release criteria passed.'),
    );
    store.replaceHistoryForExecution(
      executionId,
      failures.map<HistoryRecord>((f) => ({
        executionId,
        release: execution.release,
        build: execution.build,
        executedAt: execution.finishedAt,
        testCaseKey: f.testCaseKey,
        signature: f.fingerprint.signature,
        fingerprint: f.fingerprint.fingerprint,
        normalizedMessage: f.fingerprint.normalizedMessage,
        errorType: f.fingerprint.errorType,
        jiraKey: f.jira?.issue.key ?? null,
        classification: f.finalAnalysis.classification,
      })),
    );
    return assessment;
  }

  /**
   * Re-applies Jira links, business waivers and the release policy to a stored assessment, without re-reading results
   * or re-running anything through Playwright MCP. Used after a waiver is recorded or a bug is reported from the dashboard.
   * `change` may edit the stored failures first (e.g. link a newly reported bug). The assessment keeps its id.
   */
  async reevaluate(assessmentId: string, change?: (a: Assessment) => void): Promise<Assessment> {
    const { ai, store } = this.deps;
    const a = store.getAssessment(assessmentId);
    if (!a) throw new Error('Assessment not found');
    change?.(a);
    const policy = this.deps.policy();
    const now = new Date();
    for (const f of a.failures) {
      f.waiver = f.jira ? store.findValidWaiver(f.jira.issue.key, a.execution.release, now) : null;
    }
    const evaluation = evaluatePolicy(policy, { release: a.execution.release, health: a.health, failures: a.failures, integrations: a.integrations });
    for (const f of a.failures) {
      Object.assign(f, evaluation.impacts[f.id]);
      f.potentialGenuineDefect = f.category === 'NEW_NO_JIRA' && f.finalAnalysis.classification === 'APPLICATION_DEFECT' && !isManuallyVerified(f);
    }
    a.categoryCounts = this.countCategories(a.failures);
    a.defects = this.summarizeDefects(a.failures);
    const explanation = await ai.explainDecision({ execution: a.execution, health: a.health, categoryCounts: a.categoryCounts, decision: evaluation.decision });
    a.decision = { ...evaluation.decision, explanation };
    a.audit = { ...a.audit, policy: evaluation.decision.policy };
    store.saveAssessment(a);
    // Keep history links in step, so later runs match these failures to their Jira defects.
    const e = a.execution;
    store.replaceHistoryForExecution(
      e.executionId,
      a.failures.map<HistoryRecord>((f) => ({
        executionId: e.executionId,
        release: e.release,
        build: e.build,
        executedAt: e.finishedAt,
        testCaseKey: f.testCaseKey,
        signature: f.fingerprint.signature,
        fingerprint: f.fingerprint.fingerprint,
        normalizedMessage: f.fingerprint.normalizedMessage,
        errorType: f.fingerprint.errorType,
        jiraKey: f.jira?.issue.key ?? null,
        classification: f.finalAnalysis.classification,
      })),
    );
    return a;
  }

  /**
   * Keeps manual verifications from the latest earlier assessment of the same execution: same failure, same error
   * signature, still new without Jira. A re-run assessment should not silently drop a person's verification.
   */
  /** The latest saved assessment of this execution, if any. */
  private previousAssessment(executionId: string): Assessment | null {
    const previous = this.deps.store.listAssessments().find((x) => x.executionId === executionId);
    return (previous && this.deps.store.getAssessment(previous.id)) ?? null;
  }

  private carryOverManualVerification(executionId: string, failures: FailureRecord[]): void {
    const prev = this.previousAssessment(executionId);
    if (!prev) return;
    // "Record waiver: No" is a decision about the Jira defect: keep it for the failures still linked to that defect.
    const declined = new Map(prev.failures.filter((f) => f.jira && f.waiverDeclined).map((f) => [f.jira!.issue.key, f.waiverDeclined!]));
    for (const f of failures) {
      const d = f.jira && declined.get(f.jira.issue.key);
      if (d) f.waiverDeclined = d;
    }
    const byId = new Map(prev.failures.filter((f) => isManuallyVerified(f)).map((f) => [f.id, f]));
    for (const f of failures) {
      const p = byId.get(f.id);
      if (p && canManuallyVerify(f) && p.fingerprint.signature === f.fingerprint.signature) f.manualVerification = p.manualVerification;
    }
  }

  private countCategories(failures: FailureRecord[]): CategoryCounts {
    const unlinked = failures.filter((f) => f.category === 'NEW_NO_JIRA');
    const cls = (c: string[]) => unlinked.filter((f) => c.includes(f.finalAnalysis.classification)).length;
    return {
      knownOpenDefects: failures.filter((f) => f.category === 'KNOWN_OPEN_DEFECT').length,
      newWithoutJira: unlinked.length,
      potentialGenuineDefects: failures.filter((f) => f.potentialGenuineDefect).length,
      automationOrFlaky: cls(['AUTOMATION_SCRIPT', 'FLAKY', 'TIMING_SYNC']),
      environment: cls(['ENVIRONMENT']),
      testData: cls(['TEST_DATA']),
      inconclusive: cls(['INCONCLUSIVE']),
    };
  }

  private summarizeValidation(failures: FailureRecord[]): ValidationSummary {
    const v = failures.map((f) => f.validation);
    const attempts = v.flatMap((x) => x.attempts);
    const status = (s: string) => v.filter((x) => x.status === s).length;
    return {
      selected: v.filter((x) => x.eligible).length,
      notEligible: status('NOT_ELIGIBLE'),
      reproduced: status('REPRODUCED'),
      intermittent: status('INTERMITTENT'),
      notReproduced: status('NOT_REPRODUCED'),
      differentFailure: status('DIFFERENT_FAILURE'),
      inconclusive: status('INCONCLUSIVE'),
      totalAttempts: attempts.length,
      passedAttempts: attempts.filter((a) => a.status === 'passed').length,
      failedAttempts: attempts.filter((a) => a.status === 'failed').length,
      erroredAttempts: attempts.filter((a) => a.status === 'error').length,
    };
  }

  private summarizeDefects(failures: FailureRecord[]): DefectSummary[] {
    const map = new Map<string, DefectSummary>();
    const rank = { BLOCKING: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    for (const f of failures) {
      if (!f.jira) continue;
      const key = f.jira.issue.key;
      const existing = map.get(key);
      if (existing) {
        existing.failureIds.push(f.id);
        if (f.testCaseKey) existing.linkedTestCases.push(f.testCaseKey);
        if (rank[f.releaseImpact] < rank[existing.releaseImpact]) existing.releaseImpact = f.releaseImpact;
      } else {
        map.set(key, {
          issue: f.jira.issue,
          linkedTestCases: f.testCaseKey ? [f.testCaseKey] : [],
          failureIds: [f.id],
          category: f.category,
          waiver: f.waiver,
          waiverDeclined: isWaiverDeclined(f),
          releaseImpact: f.releaseImpact,
        });
      }
    }
    return [...map.values()].sort((a, b) => rank[a.releaseImpact] - rank[b.releaseImpact]);
  }
}
