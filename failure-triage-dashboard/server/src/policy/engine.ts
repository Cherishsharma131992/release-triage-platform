import type {
  CriterionResult,
  Decision,
  DecisionGroup,
  DecisionItem,
  FailureRecord,
  IntegrationStatus,
  JiraIssue,
  ReleaseDecision,
  ReleaseHealth,
  ReleaseImpact,
  RiskLevel,
} from '../../../contracts/domain';
import type { PassRateBasis } from '../../../contracts/domain';
import { healthAfterRerun } from '../../../contracts/health';
import { decisionGroupText, isManuallyVerified, isWaiverDeclined, needsBugReport } from '../../../contracts/domain';
import { round } from '../util/text';
import type { CheckId, ReleasePolicy } from './policy';

export interface PolicyContext {
  release: string;
  health: ReleaseHealth;
  failures: FailureRecord[];
  integrations: IntegrationStatus[];
}

export interface PolicyEvaluation {
  decision: Omit<ReleaseDecision, 'explanation'>;
  impacts: Record<string, { releaseImpact: ReleaseImpact; riskContribution: number }>;
}

const isOpen = (i: JiraIssue) => i.statusCategory !== 'Done';
const label = (f: FailureRecord) => `${f.testCaseKey ?? f.resultId} ${f.testName}`;
const defectLabel = (i: JiraIssue) => `${i.key} (${i.severity}/${i.priority}, ${i.status})`;

/** One failure (or integration) a rule flags, with the short reason it is grouped under in the decision summary. */
interface Finding {
  subject: string;
  reason: string;
  item: DecisionItem;
}

/** Why a failure's validation is pending, as a short reason shared by similar failures. */
function pendingValidationReason(f: FailureRecord): string {
  if (f.validation.status === 'DIFFERENT_FAILURE') return 'Different failure on Playwright MCP re-run';
  if (f.validation.status === 'INCONCLUSIVE' && f.finalAnalysis.classification === 'ENVIRONMENT') return 'Environment issue, Playwright MCP re-run could not complete: report it in Jira';
  if (f.validation.status === 'INCONCLUSIVE') return 'Playwright MCP validation inconclusive';
  if (f.validation.status === 'NOT_ELIGIBLE') return 'Application defect not re-validated by Playwright MCP';
  return 'Classification inconclusive';
}

const CHECK_DESCRIPTIONS: Record<CheckId, string> = {
  'min-pass-rate': 'Execution pass rate must meet the minimum threshold.',
  'no-unwaived-blocking-defects': 'No open defect at blocking severity/priority may remain without an approved waiver.',
  'no-validated-high-impact-new-defects': 'No new application defect, reproduced via Playwright, may affect a business-critical or high-priority test.',
  'business-critical-functionality-passed':
    'Business-critical test cases must not fail due to application defects that are not tracked by an open Jira defect (those need a waiver or a fix).',
  'risk-within-threshold': 'Aggregated release risk score must not exceed the approved organisational threshold.',
  'known-defects-approved': 'Every open Jira defect affecting this run must have an approved business waiver.',
  'critical-validation-complete': 'All required failure validation must be complete and conclusive.',
  'integrations-available': 'TCM, automation results, Jira and Playwright MCP data must be available.',
  'sufficient-evidence': 'AI confidence on business-critical failures must meet the minimum threshold.',
  'different-failures-verified':
    'Every new failure whose Playwright MCP re-run failed differently from the original must be manually verified, whatever the test priority.',
  'new-application-defects-reported':
    'Every new application defect reproduced by Playwright MCP must be reported in Jira (then waived or fixed), whatever the test priority.',
  'declined-waivers-fixed':
    'An open Jira defect whose business waiver was declined ("Record waiver: No") must be fixed before the release.',
};

/** Deterministic release decision engine: same inputs + same policy ⇒ same decision. */
export function evaluatePolicy(policy: ReleasePolicy, ctx: PolicyContext): PolicyEvaluation {
  const blockingSev = new Set<string>(policy.blockingDefects.severities);
  const blockingPri = new Set<string>(policy.blockingDefects.priorities);
  const isBlocking = (i: JiraIssue) => blockingSev.has(i.severity) || blockingPri.has(i.priority);
  const highImpactTest = (f: FailureRecord) => f.businessCritical || f.testPriority === 'Critical' || f.testPriority === 'High';
  const openDefect = (f: FailureRecord) => (f.jira && isOpen(f.jira.issue) ? f.jira.issue : null);

  // Per-failure release impact and risk contribution.
  const impacts: PolicyEvaluation['impacts'] = {};
  const countedDefects = new Set<string>();
  let riskScore = 0;
  for (const f of ctx.failures) {
    // A person verified the test case manually: no release impact and no risk.
    if (isManuallyVerified(f)) {
      impacts[f.id] = { releaseImpact: 'LOW', riskContribution: 0 };
      continue;
    }
    const cls = f.finalAnalysis.classification;
    let impact: ReleaseImpact = 'LOW';
    let risk = 0;
    const defect = openDefect(f);
    if (defect) {
      if (f.waiver) impact = 'LOW';
      else if (isBlocking(defect) || isWaiverDeclined(f)) impact = 'BLOCKING';
      else impact = defect.severity === 'Major' ? 'MEDIUM' : 'LOW';
      if (!countedDefects.has(defect.key)) {
        countedDefects.add(defect.key);
        risk = (policy.risk.severityWeights[defect.severity] ?? 0) * (f.waiver ? policy.risk.waivedMultiplier : 1);
      }
    } else {
      if (cls === 'APPLICATION_DEFECT') {
        const validated = f.validation.status === 'REPRODUCED' || f.validation.status === 'INTERMITTENT';
        impact = highImpactTest(f) && validated ? 'BLOCKING' : 'HIGH';
      } else if (cls === 'INCONCLUSIVE') {
        impact = f.businessCritical ? 'HIGH' : 'MEDIUM';
      }
      risk = (policy.risk.classificationWeights[cls] ?? 0) * (f.businessCritical ? policy.risk.businessCriticalMultiplier : 1);
    }
    impacts[f.id] = { releaseImpact: impact, riskContribution: round(risk, 1) };
    riskScore += risk;
  }
  // Pass rate the policy judges: by default the one after the Playwright MCP re-runs (failures that passed on re-run count as passed).
  const afterRerun = healthAfterRerun(ctx.health, ctx.failures);
  const basis: PassRateBasis = policy.thresholds.passRateBasis === 'automation-run' ? 'AUTOMATION_RUN' : 'AFTER_REVALIDATION';
  const baseHealth = basis === 'AUTOMATION_RUN' ? ctx.health : afterRerun.health;
  // Failures whose defect has an approved business waiver are accepted risk: by default they count as passed too.
  const recoveredOnRerun = (f: FailureRecord) =>
    basis === 'AFTER_REVALIDATION' && (f.validation.attempts?.length ?? 0) > 0 && f.validation.status === 'NOT_REPRODUCED';
  const waivedCounted = policy.thresholds.waivedFailuresCountAsPassed
    ? ctx.failures.filter((f) => f.waiver && (f.status === 'failed' || f.status === 'broken') && !recoveredOnRerun(f)).length
    : 0;
  // Failures a person verified manually (new, no Jira) count as passed, whatever the basis.
  const verifiedCounted = ctx.failures.filter(
    (f) => isManuallyVerified(f) && (f.status === 'failed' || f.status === 'broken') && !recoveredOnRerun(f),
  ).length;
  const extraPassed = waivedCounted + verifiedCounted;
  const passRate = extraPassed && baseHealth.executed
    ? Math.round(((baseHealth.passed + extraPassed) / baseHealth.executed) * 1000) / 10
    : baseHealth.passRate;
  const adjustments = [
    basis === 'AFTER_REVALIDATION' && afterRerun.recovered ? `${afterRerun.recovered} failure(s) passed on re-run` : null,
    waivedCounted ? `${waivedCounted} waived failure(s) counted as passed` : null,
    verifiedCounted ? `${verifiedCounted} manually verified failure(s) counted as passed` : null,
  ].filter(Boolean);
  const extras = [waivedCounted ? 'waivers' : null, verifiedCounted ? 'manual verification' : null].filter(Boolean).join(' and ');
  const basisText = basis === 'AUTOMATION_RUN'
    ? extras ? `automation run with ${extras}` : 'automation run'
    : extras ? `after Playwright MCP re-runs and ${extras}` : 'after Playwright MCP re-runs';
  const passRateText = adjustments.length
    ? `Pass rate ${passRate}% ${basisText} (automation run ${ctx.health.passRate}%; ${adjustments.join('; ')})`
    : basis === 'AUTOMATION_RUN' ? `Pass rate ${passRate}% (automation run)` : `Pass rate ${passRate}% after Playwright MCP re-runs`;
  riskScore += Math.max(0, policy.thresholds.minPassRate - passRate) * policy.risk.passRatePenaltyPerPoint;
  riskScore = round(Math.min(100, riskScore), 1);
  const riskLevel: RiskLevel =
    riskScore < policy.risk.levels.low ? 'LOW' : riskScore < policy.risk.levels.medium ? 'MEDIUM' : riskScore < policy.risk.levels.high ? 'HIGH' : 'CRITICAL';

  /** One failure per open blocking defect without an approved waiver. */
  const unwaivedBlockingDefects = () => {
    const hits = ctx.failures.filter((f) => {
      const d = openDefect(f);
      return d && isBlocking(d) && !f.waiver && !isWaiverDeclined(f);
    });
    return [...new Map(hits.map((f) => [f.jira!.issue.key, f])).values()];
  };

  const inScope = (f: FailureRecord) => policy.validation.inconclusiveScope === 'all' || f.businessCritical;

  // `evidence` is the rule's detail (criteria table); `items` group the same findings by a short shared reason for the
  // decision summary (Key release blockers / Outstanding validation), listing each failure once even when several rules
  // flag it.
  const blockingReason = 'Open blocking defect without waiver (needs a business waiver or a fix)';
  const testItem = (f: FailureRecord, detail?: string): DecisionItem => ({
    id: f.testCaseKey ?? f.resultId,
    title: [f.testName, detail].filter(Boolean).join(' — '),
  });
  const defectItem = (f: FailureRecord): DecisionItem => {
    const i = f.jira!.issue;
    return { id: i.key, title: `${i.summary} — ${i.severity}/${i.priority}, ${i.status}${f.testCaseKey ? ` · test ${f.testCaseKey}` : ''}`, url: i.url };
  };
  const finding = (f: FailureRecord, reason: string, item: DecisionItem = testItem(f)): Finding => ({ subject: f.id, reason, item });
  // `summary`: short line for the decision summary when a rule has no findings (defaults to `details`).
  const checks: Record<CheckId, () => { passed: boolean; details: string; summary?: string; evidence: string[]; items?: Finding[] }> = {
    'min-pass-rate': () => ({
      passed: passRate >= policy.thresholds.minPassRate,
      details: `${passRateText} vs. required ${policy.thresholds.minPassRate}%.`,
      summary: `Pass rate ${passRate}% vs. required ${policy.thresholds.minPassRate}%`,
      evidence: [],
    }),
    'no-unwaived-blocking-defects': () => {
      const defects = unwaivedBlockingDefects();
      return {
        passed: defects.length === 0,
        details: defects.length ? `${defects.length} unwaived blocking defect(s).` : 'No unwaived blocking defects.',
        evidence: defects.map((f) => `${defectLabel(f.jira!.issue)} — ${f.jira!.issue.summary} [${f.testCaseKey}]: needs a business waiver or a fix`),
        items: defects.map((f) => finding(f, blockingReason, defectItem(f))),
      };
    },
    'no-validated-high-impact-new-defects': () => {
      const hits = ctx.failures.filter(
        (f) =>
          f.category === 'NEW_NO_JIRA' &&
          !isManuallyVerified(f) &&
          f.finalAnalysis.classification === 'APPLICATION_DEFECT' &&
          (f.validation.status === 'REPRODUCED' || f.validation.status === 'INTERMITTENT') &&
          highImpactTest(f),
      );
      return {
        passed: hits.length === 0,
        details: hits.length ? `${hits.length} validated new high-impact application defect(s) without Jira.` : 'None found.',
        evidence: hits.map((f) => `${label(f)} — ${f.validation.status.toLowerCase()} via Playwright MCP, no Jira defect`),
        items: hits.map((f) => finding(f, `${f.validation.status === 'REPRODUCED' ? 'Reproduced' : 'Intermittent'} via Playwright MCP, no Jira defect`)),
      };
    },
    'business-critical-functionality-passed': () => {
      const hits = ctx.failures.filter(
        // A failure tracked by an open Jira defect is judged by the defect rules (REL-002 / REL-006: waiver or fix).
        (f) => f.businessCritical && f.finalAnalysis.classification === 'APPLICATION_DEFECT' && !openDefect(f) && !f.waiver && !isManuallyVerified(f),
      );
      return {
        passed: hits.length === 0,
        details: hits.length ? `${hits.length} business-critical test(s) failing due to application defects.` : 'All business-critical functionality passed or failures are non-product.',
        evidence: hits.map((f) => `${label(f)} (${f.component})`),
        items: hits.map((f) => finding(f, 'Business-critical test failing due to an application defect', testItem(f, f.component))),
      };
    },
    'risk-within-threshold': () => ({
      passed: riskScore <= policy.thresholds.maxRiskScore,
      details: `Risk score ${riskScore} vs. maximum ${policy.thresholds.maxRiskScore}.`,
      summary: `Risk score ${riskScore} vs. maximum ${policy.thresholds.maxRiskScore}`,
      evidence: [],
    }),
    'known-defects-approved': () => {
      const hits = ctx.failures.filter((f) => {
        const d = openDefect(f);
        return d && !isBlocking(d) && !f.waiver && !isWaiverDeclined(f);
      });
      const defects = [...new Map(hits.map((f) => [f.jira!.issue.key, f])).values()];
      return {
        passed: defects.length === 0,
        details: defects.length ? `${defects.length} open defect(s) without business approval / waiver.` : 'All open defects are waived or none exist.',
        evidence: defects.map((f) => `${defectLabel(f.jira!.issue)} — ${f.jira!.issue.summary} [${f.testCaseKey}]`),
        items: defects.map((f) => finding(f, 'Open defect without business waiver', defectItem(f))),
      };
    },
    'critical-validation-complete': () => {
      const hits = ctx.failures.filter(
        (f) =>
          inScope(f) &&
          !openDefect(f) &&
          !isManuallyVerified(f) &&
          (f.finalAnalysis.classification === 'INCONCLUSIVE' ||
            f.validation.status === 'INCONCLUSIVE' ||
            f.validation.status === 'DIFFERENT_FAILURE' ||
            (f.validation.status === 'NOT_ELIGIBLE' && f.finalAnalysis.classification === 'APPLICATION_DEFECT')),
      );
      return {
        passed: hits.length === 0,
        details: hits.length ? `${hits.length} failure(s) with pending/inconclusive validation.` : 'All required validation complete.',
        evidence: hits.map((f) => `${label(f)} — ${f.validation.summary}`),
        items: hits.map((f) => finding(f, pendingValidationReason(f), testItem(f, f.validation.summary))),
      };
    },
    'integrations-available': () => {
      const down = ctx.integrations.filter((i) => i.status === 'UNAVAILABLE');
      return {
        passed: down.length === 0,
        details: down.length ? `${down.length} integration(s) unavailable.` : 'All integrations available.',
        evidence: down.map((i) => `${i.name}: ${i.message ?? 'unavailable'}`),
        items: down.map((i) => ({ subject: `integration:${i.adapter}`, reason: 'Integration unavailable', item: { id: i.name, title: i.message ?? 'unavailable' } })),
      };
    },
    'sufficient-evidence': () => {
      // A manual verification is human evidence: the AI confidence no longer matters for that failure.
      const hits = ctx.failures.filter(
        (f) => f.businessCritical && !isManuallyVerified(f) && f.finalAnalysis.confidence < policy.thresholds.minConfidenceForCritical,
      );
      return {
        passed: hits.length === 0,
        details: hits.length ? `${hits.length} business-critical failure(s) below ${policy.thresholds.minConfidenceForCritical} confidence.` : 'Evidence sufficient.',
        evidence: hits.map((f) => `${label(f)} — confidence ${f.finalAnalysis.confidence}`),
        items: hits.map((f) =>
          finding(f, `Business-critical failure below ${policy.thresholds.minConfidenceForCritical} confidence`, testItem(f, `confidence ${f.finalAnalysis.confidence}`)),
        ),
      };
    },
    'declined-waivers-fixed': () => {
      // "Record waiver: No": the business will not accept these open defects for the release, so they must be fixed.
      const hits = ctx.failures.filter((f) => openDefect(f) && isWaiverDeclined(f));
      const defects = [...new Map(hits.map((f) => [f.jira!.issue.key, f])).values()];
      return {
        passed: defects.length === 0,
        details: defects.length ? `${defects.length} open defect(s) whose business waiver was declined: fix before release.` : 'No declined waivers.',
        evidence: defects.map((f) => `${defectLabel(f.jira!.issue)} — ${f.jira!.issue.summary} [${f.testCaseKey}]: waiver declined, must be fixed`),
        items: defects.map((f) => finding(f, 'Waiver declined: open defect must be fixed before release', defectItem(f))),
      };
    },
    'new-application-defects-reported': () => {
      // The "Report bug in Jira" failures. Once reported they are known open defects, and REL-006 asks for a waiver.
      const hits = ctx.failures.filter(needsBugReport);
      return {
        passed: hits.length === 0,
        details: hits.length
          ? `${hits.length} reproduced application defect(s) not yet reported in Jira.`
          : 'All reproduced application defects are reported in Jira.',
        evidence: hits.map((f) =>
          f.closedDefect
            ? `${label(f)} — reproduced via Playwright MCP, matches closed bug ${f.closedDefect.issue.key}: reopen it or report a new bug in Jira`
            : `${label(f)} — reproduced via Playwright MCP, report the bug in Jira`,
        ),
        items: hits.map((f) =>
          f.closedDefect
            ? finding(f, 'Reproduced via Playwright MCP, matches a closed bug: reopen it or report a new bug in Jira', testItem(f, `closed bug ${f.closedDefect.issue.key}`))
            : finding(f, 'Reproduced via Playwright MCP, report the bug in Jira'),
        ),
      };
    },
    'different-failures-verified': () => {
      // "Different failure" in the Re-validation column: the re-run neither confirmed nor cleared the original failure,
      // so a person must check it (the "Manually verified" toggle). Jira-tracked failures are left to the defect rules.
      const hits = ctx.failures.filter(
        (f) => f.category === 'NEW_NO_JIRA' && f.validation.status === 'DIFFERENT_FAILURE' && !isManuallyVerified(f),
      );
      return {
        passed: hits.length === 0,
        details: hits.length
          ? `${hits.length} failure(s) with a different failure on the Playwright MCP re-run, not manually verified.`
          : 'All failures with a different failure on re-run are manually verified, or none exist.',
        evidence: hits.map((f) => `${label(f)} — different failure on Playwright MCP re-run, not manually verified`),
        items: hits.map((f) => finding(f, 'Different failure on Playwright MCP re-run, not manually verified')),
      };
    },
  };

  const itemsByRule = new Map<string, Finding[] | undefined>();
  const summaryByRule = new Map<string, string>();
  const criteria: CriterionResult[] = policy.rules
    .filter((r) => r.enabled)
    .map((r) => {
      const result = checks[r.check]();
      itemsByRule.set(r.id, result.items);
      summaryByRule.set(r.id, result.summary ?? result.details);
      return {
        ruleId: r.id,
        name: r.name,
        description: r.description ?? CHECK_DESCRIPTIONS[r.check],
        mandatory: true,
        passed: result.passed,
        outcomeIfFailed: r.onFail,
        details: result.details,
        evidence: result.evidence,
        policyRef: `${policy.policy.name} v${policy.policy.version} §${r.id}`,
      };
    });

  const failed = criteria.filter((c) => !c.passed);
  const decision: Decision = failed.some((c) => c.outcomeIfFailed === 'NO_GO') ? 'NO_GO' : failed.length ? 'HOLD' : 'GO';
  const unique = (xs: string[]) => [...new Set(xs)];
  /**
   * Findings of the failed rules with this outcome, grouped by reason ("reason: C56, C57"); each failure is listed once
   * (the first rule in policy order wins). Rules without findings (pass rate, risk) give their details line.
   */
  const summarize = (outcome: Decision, extra: Finding[] = []): DecisionGroup[] => {
    const seen = new Set<string>();
    const groups = new Map<string, DecisionGroup>();
    const add = (x: Finding) => {
      if (seen.has(x.subject)) return;
      seen.add(x.subject);
      const g = groups.get(x.reason) ?? groups.set(x.reason, { reason: x.reason, items: [] }).get(x.reason)!;
      if (!g.items.some((i) => i.id === x.item.id)) g.items.push(x.item);
    };
    for (const c of failed.filter((x) => x.outcomeIfFailed === outcome)) {
      const items = itemsByRule.get(c.ruleId);
      if (items?.length) items.forEach(add);
      else {
        const line = summaryByRule.get(c.ruleId) ?? c.details;
        if (!groups.has(line)) groups.set(line, { reason: line, items: [] });
      }
    }
    extra.forEach(add);
    return [...groups.values()];
  };
  const blockerGroups = summarize('NO_GO');
  // HOLD-rule findings, plus blocking defects waiting for a business waiver (also when the blocking-defect rule is a NO-GO rule).
  const outstandingGroups = summarize(
    'HOLD',
    unwaivedBlockingDefects().map((f) => finding(f, blockingReason, defectItem(f))),
  );

  return {
    decision: {
      decision,
      riskScore,
      riskLevel,
      passRate,
      passRateBasis: basis,
      waivedCountedAsPassed: waivedCounted,
      manuallyVerifiedCountedAsPassed: verifiedCounted,
      criteria,
      blockers: blockerGroups.map(decisionGroupText),
      outstandingValidations: outstandingGroups.map(decisionGroupText),
      blockerGroups,
      outstandingGroups,
      acceptedRisks: unique(
        ctx.failures
          .filter((f) => f.waiver && f.jira)
          .map((f) => `${f.jira!.issue.key} waived by ${f.waiver!.approvedBy} (${f.waiver!.approverRole}) until ${f.waiver!.expiresAt.slice(0, 10)}`),
      ),
      businessCriticalImpacted: unique(
        ctx.failures
          .filter((f) => f.businessCritical)
          .map((f) => `${label(f)} (${f.component}) — ${f.finalAnalysis.classification.replace(/_/g, ' ').toLowerCase()}${isManuallyVerified(f) ? ', manually verified' : ''}`),
      ),
      policy: { name: policy.policy.name, version: policy.policy.version, hash: policy.hash },
    },
    impacts,
  };
}
