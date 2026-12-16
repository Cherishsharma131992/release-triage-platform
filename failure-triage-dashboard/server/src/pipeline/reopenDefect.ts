import type { DefectTrackerAdapter } from '../../../contracts/adapters';
import { canReopenDefect, type Assessment, type DefectComment, type FailureRecord, type ReportedDefect } from '../../../contracts/domain';
import type { Store } from '../store/store';
import { BugReportError, errorHeadline } from './bugReport';

/** Why a failure's closed bug cannot be reopened (null when it can). */
export function whyNotReopenable(f: FailureRecord): string | null {
  if (f.reportedDefect) return `Already ${f.reportedDefect.action === 'REOPENED' ? 'reopened' : 'reported'} as ${f.reportedDefect.key}`;
  if (!f.closedDefect) return 'No closed Jira bug matches this failure';
  if (!canReopenDefect(f)) return 'Only new application defects reproduced by Playwright MCP can reopen a closed bug';
  return null;
}

/** Comment added to the bug when it is reopened (editable on the dashboard before sending). */
export function reopenComment(a: Assessment, f: FailureRecord): string {
  const e = a.execution;
  const test = `${f.testCaseKey ? `${f.testCaseKey} ` : ''}"${f.testName}"`;
  const error = errorHeadline(f.errorMessage);
  const failed = f.validation.attempts.filter((x) => x.status === 'failed').length;
  return [
    `Reopened by the release triage dashboard: this bug re-occurred in release ${e.release} (build ${e.build}, ${e.environment}).`,
    `Automated test ${test} failed in the run of ${new Date(e.startedAt).toISOString().slice(0, 10)}${
      failed ? ` and Playwright MCP reproduced it (${failed} of ${f.validation.attempts.length} re-run attempt(s) failed)` : ''
    }.`,
    ...(error ? [`Error: ${error}`] : []),
  ].join('\n');
}

/** Reopens the closed Jira bug a failure matches and records it on the failure (like a reported bug). */
export class DefectReopener {
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly defects: () => DefectTrackerAdapter,
    /** Re-applies waivers and the release policy to the stored assessment after `change`. */
    private readonly reevaluate: (assessmentId: string, change: (a: Assessment) => void) => Promise<Assessment>,
  ) {}

  private find(assessmentId: string, failureId: string) {
    const a = this.store.getAssessment(assessmentId);
    if (!a) throw new BugReportError('Assessment not found', 404);
    const f = a.failures.find((x) => x.id === failureId);
    if (!f) throw new BugReportError('Failure not found', 404);
    return { a, f };
  }

  options(assessmentId: string, failureId: string) {
    const { a, f } = this.find(assessmentId, failureId);
    const reason = whyNotReopenable(f);
    if (reason) throw new BugReportError(reason, 409);
    const tracker = this.defects();
    return {
      match: f.closedDefect!,
      comment: reopenComment(a, f),
      canComment: !!tracker.addComment,
      supported: !!tracker.reopenIssue,
    };
  }

  async reopen(assessmentId: string, failureId: string, comment: string) {
    const tracker = this.defects();
    if (!tracker.reopenIssue) throw new BugReportError(`${tracker.name} does not support reopening issues`, 501);
    const lock = `${assessmentId}/${failureId}`;
    if (this.inFlight.has(lock)) throw new BugReportError('This bug is already being reopened', 409);
    this.inFlight.add(lock);
    try {
      const { f } = this.find(assessmentId, failureId);
      const reason = whyNotReopenable(f);
      if (reason) throw new BugReportError(reason, 409);
      const before = f.closedDefect!;
      const issue = await tracker.reopenIssue(before.issue.key);
      let added: DefectComment | null = null;
      let warning: string | null = null;
      if (comment.trim() && tracker.addComment) {
        try {
          const c = await tracker.addComment(issue.key, comment.trim());
          added = { id: c.id, issueKey: issue.key, text: comment.trim(), url: c.url, addedAt: new Date().toISOString() };
        } catch (err) {
          warning = `${issue.key} was reopened, but the comment could not be added: ${(err as Error).message}`;
        }
      }
      const reopened: ReportedDefect = {
        key: issue.key,
        url: issue.url,
        summary: issue.summary,
        issueType: issue.issueType,
        reportedAt: new Date().toISOString(),
        attachments: 0,
        action: 'REOPENED',
      };
      // The failure is tracked by the reopened bug now: link it as a known open defect and re-apply the release policy.
      const assessment = await this.reevaluate(assessmentId, (a) => {
        const target = a.failures.find((x) => x.id === failureId);
        if (!target) throw new BugReportError('Failure not found', 404);
        target.reportedDefect = reopened;
        target.category = 'KNOWN_OPEN_DEFECT';
        target.jira = {
          issue,
          score: before.score,
          method: before.method,
          reasons: [`Reopened from the dashboard (was ${before.issue.status})`, ...before.reasons.filter((r) => !/^Bug is /.test(r))],
        };
        target.closedDefect = null;
        if (added) target.jiraComments = [...(target.jiraComments ?? []), added];
      });
      return { reopened, issue, warning, assessment };
    } finally {
      this.inFlight.delete(lock);
    }
  }
}
