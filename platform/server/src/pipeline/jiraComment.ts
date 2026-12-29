import type { DefectTrackerAdapter } from '../../../contracts/adapters';
import { displayCategory, type Assessment, type CommentTemplate, type DefectComment, type FailureRecord } from '../../../contracts/domain';
import type { Store } from '../store/store';
import { BugReportError, errorHeadline } from './bugReport';

export const COMMENT_MAX = 10_000;

/** A comment can be added to the Jira defect of a failure that is a known open defect. */
export function canCommentOnJira(f: FailureRecord): boolean {
  return displayCategory(f.category) === 'KNOWN_OPEN_DEFECT' && !!f.jira;
}

const day = (iso: string) => new Date(iso).toISOString().slice(0, 10);

/** Predefined comments for the dashboard to offer; the user can edit any of them or write their own. */
export function commentTemplates(a: Assessment, f: FailureRecord): CommentTemplate[] {
  const e = a.execution;
  const test = `${f.testCaseKey ? `${f.testCaseKey} ` : ''}"${f.testName}"`;
  const where = `release ${e.release} (build ${e.build}, ${e.environment})`;
  const error = errorHeadline(f.errorMessage);
  const errorLine = error ? `\nError: ${error}` : '';
  const failedAttempts = f.validation.attempts.filter((x) => x.status === 'failed').length;
  const templates: CommentTemplate[] = [
    {
      id: 'reoccurred',
      label: `Re-occurred in release ${e.release}`,
      text: `This defect re-occurred in ${where}.\nAutomated test ${test} failed again in the run of ${day(e.startedAt)}.${errorLine}`,
    },
    {
      id: 'still-open',
      label: 'Still failing, affects the release decision',
      text:
        `This defect is still reproducible in ${where} and affects the release decision ` +
        `(${a.decision.decision.replace('_', '-')}).\nPlease prioritise a fix or record a business waiver for release ${e.release}.`,
    },
  ];
  if (failedAttempts > 0) {
    templates.push({
      id: 'mcp-reproduced',
      label: 'Reproduced by Playwright MCP re-run',
      text:
        `Re-run through Playwright MCP for ${where}: ${failedAttempts} of ${f.validation.attempts.length} attempt(s) failed.\n` +
        `Test ${test}.${errorLine}`,
    });
  }
  templates.push({ id: 'custom', label: 'Own comment', text: '' });
  return templates;
}

/** Adds comments to the Jira defects of known open defects and records them on the assessment's failure. */
export class JiraCommenter {
  private readonly inFlight = new Set<string>();

  constructor(private readonly store: Store, private readonly defects: () => DefectTrackerAdapter) {}

  private find(assessmentId: string, failureId: string) {
    const a = this.store.getAssessment(assessmentId);
    if (!a) throw new BugReportError('Assessment not found', 404);
    const f = a.failures.find((x) => x.id === failureId);
    if (!f) throw new BugReportError('Failure not found', 404);
    if (!canCommentOnJira(f)) throw new BugReportError('Comments can only be added to failures that are known open Jira defects', 409);
    return { a, f, issueKey: f.jira!.issue.key };
  }

  options(assessmentId: string, failureId: string) {
    const { a, f, issueKey } = this.find(assessmentId, failureId);
    return { issueKey, issueUrl: f.jira!.issue.url, templates: commentTemplates(a, f), comments: f.jiraComments ?? [] };
  }

  async add(assessmentId: string, failureId: string, text: string) {
    const tracker = this.defects();
    if (!tracker.addComment) throw new BugReportError(`${tracker.name} does not support adding comments`, 501);
    const { issueKey } = this.find(assessmentId, failureId);
    const lock = `${assessmentId}/${failureId}`;
    if (this.inFlight.has(lock)) throw new BugReportError('A comment is already being added', 409);
    this.inFlight.add(lock);
    try {
      const added = await tracker.addComment(issueKey, text);
      const comment: DefectComment = { id: added.id, issueKey, text, url: added.url, addedAt: new Date().toISOString() };
      // Re-read so a concurrent save of the same assessment is not overwritten with stale data.
      const fresh = this.find(assessmentId, failureId);
      fresh.f.jiraComments = [...(fresh.f.jiraComments ?? []), comment];
      this.store.saveAssessment(fresh.a);
      return { comment, assessment: fresh.a };
    } finally {
      this.inFlight.delete(lock);
    }
  }
}
