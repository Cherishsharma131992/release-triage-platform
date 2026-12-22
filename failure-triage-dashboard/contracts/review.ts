/** Review state of failure rows: shared by the dashboard (Failures table, final outcome pie) and the PDF report. */
import { canManuallyVerify, canReportDefect, isManuallyVerified, isWaiverDeclined, passedInPlaywrightMcp, type FailureRecord } from './domain';

/**
 * What a failure row still needs, shown as its colour in the Failures table:
 * PASSED (green): passed in the Playwright MCP re-run or manually verified;
 * REPORT_BUG (orange): new application defect reproduced by Playwright MCP, or new environment issue, no Jira yet;
 * VERIFY (yellow): new failure without Jira that a person should verify manually;
 * OTHER: tracked in Jira (known open defect) or already reported.
 */
export type RowStatus = 'PASSED' | 'REPORT_BUG' | 'VERIFY' | 'OTHER';

export function rowStatus(f: FailureRecord): RowStatus {
  if (f.category === 'NEW_NO_JIRA' && (passedInPlaywrightMcp(f) || isManuallyVerified(f))) return 'PASSED';
  if (canReportDefect(f)) return 'REPORT_BUG';
  if (canManuallyVerify(f)) return 'VERIFY';
  return 'OTHER';
}

/**
 * Whether a person still has to review a failure row:
 * PENDING: a bug to report or reopen in Jira; a new failure to verify manually; or an open Jira defect (known, or
 *   reported / reopened from the dashboard) without a business waiver or a comment added from the dashboard;
 * DONE: reviewed: the defect has an approved or declined ("No") waiver, or a comment added from the dashboard (reopening adds one),
 *   or the test case was verified manually;
 * NONE: nothing to review (passed in the Playwright MCP re-run, or its Jira bug is already done).
 */
export type ReviewState = 'PENDING' | 'DONE' | 'NONE';

/** An open Jira defect (matched, or reported / reopened from the dashboard): it can get a business waiver (Yes / No). */
export const canDecideWaiver = (f: FailureRecord) =>
  !f.waiver && (f.jira ? f.jira.issue.statusCategory !== 'Done' : !!f.reportedDefect);

/** An open Jira defect whose waiver is still undecided (neither waived nor declined). */
export const needsWaiverDecision = (f: FailureRecord) => canDecideWaiver(f) && !isWaiverDeclined(f);

/** A comment was added to the failure's Jira defect from the dashboard (e.g. "re-occurred in this release"). */
const commentedInJira = (f: FailureRecord) => (f.jiraComments?.length ?? 0) > 0;

export function reviewState(f: FailureRecord): ReviewState {
  const status = rowStatus(f);
  if (status === 'REPORT_BUG' || status === 'VERIFY' || (needsWaiverDecision(f) && !commentedInJira(f))) return 'PENDING';
  if (f.waiver || isWaiverDeclined(f) || isManuallyVerified(f) || commentedInJira(f)) return 'DONE';
  return 'NONE';
}
