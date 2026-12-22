import type { DefectAttachment, DefectTrackerAdapter } from '../../../contracts/adapters';
import { APP_NAME, canReportEnvironmentIssue, passedInPlaywrightMcp } from '../../../contracts/domain';
import type { Assessment, Attachment, DefectCreateOptions, FailureRecord, JiraPriority, NewDefectDraft, ReleaseImpact, ReportedDefect } from '../../../contracts/domain';
import type { Store } from '../store/store';

/**
 * A failure can be reported as a new bug when it has no Jira and is either an application defect reproduced by
 * Playwright MCP, or an environment issue that did not pass in the re-run.
 */
export function canReportBug(f: FailureRecord): boolean {
  return whyNotReportable(f) === null;
}

export function whyNotReportable(f: FailureRecord): string | null {
  if (f.reportedDefect) return `Already reported as ${f.reportedDefect.key}`;
  if (f.category !== 'NEW_NO_JIRA') return 'Only failures without a matching Jira defect can be reported';
  if (canReportEnvironmentIssue(f)) return null;
  if (f.finalAnalysis.classification === 'ENVIRONMENT' && passedInPlaywrightMcp(f)) {
    return 'The environment issue did not occur in the Playwright MCP re-run: nothing to report';
  }
  if (f.finalAnalysis.classification !== 'APPLICATION_DEFECT') return 'Only application defects and environment issues can be reported';
  if (f.validation.status !== 'REPRODUCED') return 'Only failures reproduced by the Playwright MCP re-run can be reported';
  return null;
}

const IMPACT_PRIORITY: Record<ReleaseImpact, JiraPriority> = { BLOCKING: 'Highest', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };
const MAX_ATTACHMENTS = 5;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Short, readable reason for a bug title: Playwright's Expected/Received pair when present, else the first error line. */
export function errorHeadline(message: string | null): string {
  const lines = (message ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const value = (re: RegExp) => lines.find((l) => re.test(l))?.replace(re, '').trim();
  const expected = value(/^Expected(?: [a-z]+)?:\s*/);
  const received = value(/^Received(?: [a-z]+)?:\s*/);
  if (expected !== undefined && received !== undefined) return `expected ${expected}, received ${received || '""'}`;
  return (lines[0] ?? '').replace(/^Error:\s*/, '');
}

/** Screenshots of the original run and of the Playwright MCP re-runs (the evidence attached to the bug). */
export function evidenceFor(f: FailureRecord): Attachment[] {
  const all = [...f.attachments, ...f.validation.attempts.flatMap((a) => a.attachments)];
  const seen = new Set<string>();
  return all.filter((a) => a.kind === 'screenshot' && !seen.has(a.id) && seen.add(a.id)).slice(0, MAX_ATTACHMENTS);
}

/** Prefills a bug report from the failure; the dashboard shows it for review before anything is sent. */
export function buildBugDraft(a: Assessment, f: FailureRecord, options: DefectCreateOptions): NewDefectDraft {
  const ai = f.finalAnalysis;
  const e = a.execution;
  const env = ai.classification === 'ENVIRONMENT';
  const tc = f.testCase;
  const error = clip(errorHeadline(f.errorMessage), 140);
  const summary = clip(`${env ? '[Environment] ' : ''}${f.testCaseKey ? `[${f.testCaseKey}] ` : ''}${f.testName}${error ? `: ${error}` : ''}`, 250);

  const steps = tc?.steps.length
    ? tc.steps.map((s) => `- ${s.action}${s.expected ? ` (expected: ${s.expected})` : ''}`)
    : [`- Run the automated test ${f.scriptPath ?? f.testName}`];
  const expected = tc?.steps.at(-1)?.expected || tc?.objective || 'The test passes.';
  const attempts = f.validation.attempts.map(
    (at) => `- Attempt ${at.attempt}: ${at.status.toUpperCase()} in ${(at.durationMs / 1000).toFixed(1)}s${at.similarityToOriginal !== null ? `, similarity to the original failure ${at.similarityToOriginal}` : ''}`,
  );
  const stack = (f.stackTrace ?? '').split('\n').slice(0, 15).join('\n').trim();

  const description = [
    '## Summary',
    ai.rootCause,
    '',
    '## Test case',
    `- Key: ${f.testCaseKey ?? 'not linked'}`,
    `- Name: ${f.testName}`,
    `- Component: ${f.component}${f.businessCritical ? ' (business-critical)' : ''}`,
    ...(f.scriptPath ? [`- Automation script: ${f.scriptPath}`] : []),
    '',
    '## Environment',
    `- Release: ${e.release}`,
    `- Build: ${e.build}`,
    `- Environment: ${e.environment}`,
    `- Execution: ${e.executionId} (${new Date(e.startedAt).toISOString()})`,
    ...(e.ciJobUrl ? [`- CI job: ${e.ciJobUrl}`] : []),
    '',
    '## Steps to reproduce',
    ...steps,
    '',
    '## Expected result',
    expected,
    '',
    '## Actual result',
    '```',
    (f.errorMessage ?? 'No error message recorded.').trim(),
    '```',
    '',
    '## Playwright MCP re-validation',
    `${f.validation.status.replace(/_/g, ' ')}: ${f.validation.summary}`,
    ...attempts,
    '',
    '## Triage',
    `- Classification: ${env ? 'environment issue' : 'application defect'} (confidence ${Math.round(ai.confidence * 100)}%, ${ai.analyzedBy.provider}/${ai.analyzedBy.model})`,
    `- Release impact: ${f.releaseImpact.toLowerCase()}`,
    `- Recurrence: ${f.recurrence.replace(/_/g, ' ').toLowerCase()}`,
    `- Failure fingerprint: ${f.fingerprint.fingerprint}`,
    `- Recommended action: ${ai.recommendedAction}`,
    ...(stack ? ['', '## Stack trace', '```', stack, '```'] : []),
    '',
    `Reported from the ${APP_NAME}.`,
  ].join('\n');

  const priority = IMPACT_PRIORITY[f.releaseImpact];
  return {
    project: options.projects[0] ?? '',
    issueType: options.issueTypes[0] ?? 'Bug',
    summary,
    description,
    priority: options.fields.priority ? (options.priorities.includes(priority) ? priority : options.priorities[0] ?? null) : null,
    // The test case key label links later failures of this test to the bug (Jira correlation).
    // "environment" makes later runs that match this issue count as environment issues, not product defects.
    labels: options.fields.labels ? [...(f.testCaseKey ? [f.testCaseKey] : []), 'release-triage', 'automation-failure', ...(env ? ['environment'] : [])] : [],
    components: options.fields.components && f.component ? [f.component] : [],
    affectsVersions: options.fields.affectsVersions && e.release ? [e.release] : [],
  };
}

export class BugReportError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Creates bugs in the defect tracker and records them on the assessment's failure. */
export class BugReporter {
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly defects: () => DefectTrackerAdapter,
    /** Re-applies Jira links, waivers and the release policy to the stored assessment after `change`. */
    private readonly reevaluate?: (assessmentId: string, change: (a: Assessment) => void) => Promise<Assessment>,
  ) {}

  private tracker() {
    const t = this.defects();
    if (!t.createOptions || !t.createIssue) throw new BugReportError(`${t.name} does not support creating issues`, 501);
    return t as Required<Pick<DefectTrackerAdapter, 'createOptions' | 'createIssue'>> & DefectTrackerAdapter;
  }

  private find(assessmentId: string, failureId: string) {
    const a = this.store.getAssessment(assessmentId);
    if (!a) throw new BugReportError('Assessment not found', 404);
    const f = a.failures.find((x) => x.id === failureId);
    if (!f) throw new BugReportError('Failure not found', 404);
    return { a, f };
  }

  async draft(assessmentId: string, failureId: string) {
    const { a, f } = this.find(assessmentId, failureId);
    const reason = whyNotReportable(f);
    if (reason) throw new BugReportError(reason, 409);
    const options = await this.tracker().createOptions();
    return { draft: buildBugDraft(a, f, options), options, evidence: options.fields.attachments ? evidenceFor(f) : [] };
  }

  async report(assessmentId: string, failureId: string, draft: NewDefectDraft, attachEvidence: boolean) {
    const lock = `${assessmentId}/${failureId}`;
    if (this.inFlight.has(lock)) throw new BugReportError('This bug is already being reported', 409);
    this.inFlight.add(lock);
    try {
      const { f } = this.find(assessmentId, failureId);
      const reason = whyNotReportable(f);
      if (reason) throw new BugReportError(reason, 409);
      const files: DefectAttachment[] = attachEvidence
        ? evidenceFor(f).flatMap((att) => {
            const stored = this.store.getArtifact(att.id);
            if (!stored) return [];
            const data = stored.encoding === 'base64' ? Buffer.from(stored.content, 'base64') : Buffer.from(stored.content, 'utf8');
            return [{ name: att.name, contentType: att.contentType, data }];
          })
        : [];
      const created = await this.tracker().createIssue(draft, files);
      const reported: ReportedDefect = {
        key: created.issue.key,
        url: created.issue.url,
        summary: created.issue.summary,
        issueType: created.issue.issueType,
        reportedAt: new Date().toISOString(),
        attachments: created.attached,
      };
      // The failure is now tracked by the new issue: link it (as a re-run would) so it shows under Defect information,
      // can be waived, and the release policy is re-applied right away (no new Playwright MCP run).
      const link = (a: Assessment) => {
        const target = a.failures.find((x) => x.id === failureId);
        if (!target) throw new BugReportError('Failure not found', 404);
        target.reportedDefect = reported;
        target.category = 'KNOWN_OPEN_DEFECT';
        target.jira = { issue: created.issue, score: 1, method: 'TEST_CASE_LINK', reasons: [`Reported from the dashboard as ${reported.key}`] };
      };
      let assessment: Assessment;
      if (this.reevaluate) {
        assessment = await this.reevaluate(assessmentId, link);
      } else {
        // Re-read so a concurrent save of the same assessment is not overwritten with stale data.
        assessment = this.find(assessmentId, failureId).a;
        link(assessment);
        this.store.saveAssessment(assessment);
      }
      return { reported, warning: created.warning ?? null, assessment };
    } finally {
      this.inFlight.delete(lock);
    }
  }
}
