import type {
  AiReview,
  AiStatus,
  Assessment,
  AssessmentListItem,
  AssessmentProgress,
  Attachment,
  CommentTemplate,
  DefectComment,
  DefectCreateOptions,
  ExecutionSummary,
  FailureRecord,
  JiraIssue,
  JiraMatch,
  NewDefectDraft,
  ReportedDefect,
  UploadValidation,
  Waiver,
} from '../../contracts/domain';

export type * from '../../contracts/domain';
export type { ScriptFixItem, ScriptFixReport } from '../../contracts/scriptFixes';
import type { ScriptFixReport } from '../../contracts/scriptFixes';
import { canManuallyVerify, canReportDefect, displayCategory, isManuallyVerified, isWaiverDeclined, passedInPlaywrightMcp } from '../../contracts/domain';
export { APP_NAME, ASSESSMENT_STEPS, canAiReview, canManuallyVerify, canReopenDefect, canReportEnvironmentIssue, isEnvironmentIssue, displayCategory, isManuallyVerified, isWaiverDeclined, knownOpenDefectCount, passedInPlaywrightMcp } from '../../contracts/domain';

/** API error with the server's optional hints (e.g. why an upload was rejected). */
export class ApiError extends Error {
  constructor(message: string, readonly details: string[] = []) {
    super(message);
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error ?? `HTTP ${res.status}`, Array.isArray(body.details) ? body.details : []);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const post = (url: string, body?: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

/** Upload flow: start → send each file (or a .zip) → complete (validates and starts the assessment). */
export const uploads = {
  start: (meta: { release?: string; environment?: string; build?: string }) =>
    post('/api/uploads', meta).then((r) => json<{ uploadId: string; limits: { fileBytes: number; totalBytes: number; files: number } }>(r)),
  sendFile: (uploadId: string, file: File) =>
    fetch(`/api/uploads/${uploadId}/files/${encodeURIComponent(file.name)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    }).then((r) => json<void>(r)),
  /** `mcpAttempts`: the "Retry count for Playwright MCP" (1–3), how many times each eligible failure is re-run. */
  complete: (uploadId: string, mcpAttempts: number) =>
    post(`/api/uploads/${uploadId}/complete`, { mcpAttempts }).then((r) => json<{ executionId: string; validation: UploadValidation }>(r)),
  discard: (uploadId: string) => fetch(`/api/uploads/${uploadId}`, { method: 'DELETE' }).catch(() => undefined),
  progress: (executionId: string) => fetch(`/api/executions/${encodeURIComponent(executionId)}/progress`).then((r) => json<AssessmentProgress>(r)),
};

export const api = {
  listAssessments: () => fetch('/api/assessments').then((r) => json<AssessmentListItem[]>(r)),
  getAssessment: (id: string) => fetch(`/api/assessments/${id}`).then((r) => json<Assessment>(r)),
  listExecutions: () => fetch('/api/executions').then((r) => json<Array<ExecutionSummary & { assessed: boolean }>>(r)),
  runAssessment: (executionId: string) =>
    fetch('/api/assessments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ executionId }),
    }).then((r) => json<Assessment>(r)),
  /** Saves the waiver; with assessmentId the server re-applies the release policy (no Playwright MCP re-run) and returns the assessment. */
  addWaiver: (w: Omit<Waiver, 'id' | 'approvedAt'> & { assessmentId?: string }) =>
    fetch('/api/waivers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(w),
    }).then((r) => json<Waiver & { assessment?: Assessment }>(r)),
  artifactUrl: (id: string) => `/api/artifacts/${encodeURIComponent(id)}`,
  /** Scripts to Fix Report: automation scripts that need fixing, from this run and earlier runs. */
  scriptFixes: (assessmentId: string) => fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/script-fixes`).then((r) => json<ScriptFixReport>(r)),
  /** Fetches a PDF report of the assessment (release report, or the Scripts to Fix Report) and saves it under the server's file name. */
  downloadReport: async (assessmentId: string, file: 'report.pdf' | 'script-fixes.pdf' = 'report.pdf') => {
    const res = await fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/${file}`);
    if (!res.ok) await json<never>(res);
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'release-report.pdf';
    const url = URL.createObjectURL(await res.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return name;
  },
  bugDraft: (assessmentId: string, failureId: string) =>
    fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/bug-draft`)
      .then((r) => json<{ draft: NewDefectDraft; options: DefectCreateOptions; evidence: Attachment[] }>(r)),
  /** Prefilled Jira ticket listing the scripts to fix (Scripts to Fix Report). */
  scriptFixTicketDraft: (assessmentId: string) =>
    fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/script-fixes/ticket-draft`)
      .then((r) => json<{ draft: NewDefectDraft; options: DefectCreateOptions; evidence: Attachment[] }>(r)),
  createScriptFixTicket: (assessmentId: string, draft: NewDefectDraft) =>
    post(`/api/assessments/${encodeURIComponent(assessmentId)}/script-fixes/ticket`, { draft, attachEvidence: false })
      .then((r) => json<{ reported: ReportedDefect; warning: string | null; assessment: Assessment }>(r)),
  reportBug: (assessmentId: string, failureId: string, draft: NewDefectDraft, attachEvidence: boolean) =>
    post(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/bug`, { draft, attachEvidence })
      .then((r) => json<{ reported: ReportedDefect; warning: string | null; assessment: Assessment }>(r)),
  jiraCommentOptions: (assessmentId: string, failureId: string) =>
    fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/jira-comment`)
      .then((r) => json<{ issueKey: string; issueUrl: string; templates: CommentTemplate[]; comments: DefectComment[] }>(r)),
  addJiraComment: (assessmentId: string, failureId: string, text: string) =>
    post(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/jira-comment`, { text })
      .then((r) => json<{ comment: DefectComment; assessment: Assessment }>(r)),
  /** The closed Jira bug a failure matches and a prefilled comment, for "Reopen existing bug". */
  reopenOptions: (assessmentId: string, failureId: string) =>
    fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/reopen`)
      .then((r) => json<{ match: JiraMatch; comment: string; canComment: boolean; supported: boolean }>(r)),
  /** Reopens the failure's closed Jira bug (adding the comment) and returns the re-evaluated assessment. */
  reopenBug: (assessmentId: string, failureId: string, comment: string) =>
    post(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/reopen`, { comment })
      .then((r) => json<{ reopened: ReportedDefect; issue: JiraIssue; warning: string | null; assessment: Assessment }>(r)),
  /** Marks a new failure (no Jira) as manually verified or clears it; returns the re-evaluated assessment. */
  /** "Record waiver: No" (declined) or "Yes" (clears it) for an open Jira defect; returns the re-evaluated assessment. */
  setWaiverDecision: (assessmentId: string, jiraKey: string, declined: boolean) =>
    fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/defects/${encodeURIComponent(jiraKey)}/waiver-decision`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ declined }),
    }).then((r) => json<{ assessment: Assessment }>(r)).then((r) => r.assessment),
  setManualVerification: (assessmentId: string, failureId: string, verified: boolean) =>
    fetch(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/manual-verification`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verified }),
    }).then((r) => json<{ assessment: Assessment }>(r)).then((r) => r.assessment),
  /** "Enable AI" switch: AI status (API key set and accepted). */
  aiStatus: () => fetch('/api/ai').then((r) => json<AiStatus>(r)),
  setAiEnabled: (enabled: boolean) =>
    fetch('/api/ai', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) }).then((r) => json<AiStatus>(r)),
  /** "Validate using AI": the AI reviews the failure (advisory); returns the saved review and assessment. */
  aiReview: (assessmentId: string, failureId: string) =>
    post(`/api/assessments/${encodeURIComponent(assessmentId)}/failures/${encodeURIComponent(failureId)}/ai-review`)
      .then((r) => json<{ review: AiReview; assessment: Assessment }>(r)),
};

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
  if (canReportBug(f)) return 'REPORT_BUG';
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

/** What a pending row needs, for its badge tooltip. */
export function reviewNeed(f: FailureRecord): string {
  const status = rowStatus(f);
  if (status === 'REPORT_BUG' && f.finalAnalysis.classification === 'ENVIRONMENT') return 'Environment issue: report it in Jira for the team that owns the environment';
  if (status === 'REPORT_BUG') return f.closedDefect ? 'Reopen the matching closed bug, or report a new bug in Jira' : 'Report the bug in Jira';
  if (status === 'VERIFY') return 'Verify the test case manually';
  const key = f.jira?.issue.key ?? f.reportedDefect?.key;
  return `Open defect ${key}: add a comment in Jira, or decide on a business waiver (Yes: record it, No: it must be fixed)`;
}

/** Same rule as the server: a comment can be added to the Jira defect of a known open defect. */
export const canCommentOnJira = (f: FailureRecord) => displayCategory(f.category) === 'KNOWN_OPEN_DEFECT' && !!f.jira;

/**
 * Same rule as the server: new (no Jira), not yet reported, and either an application defect reproduced by the
 * Playwright MCP re-run or an environment issue that did not pass in the re-run.
 */
export const canReportBug = (f: FailureRecord) => canReportDefect(f);

export const pretty = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export const decisionLabel = (d: string) => d.replace('_', '-');
export const pct = (n: number) => `${Math.round(n * 100)}%`;

/** True only when an LLM (openai/anthropic) did the analysis; the built-in provider is rule-based, not AI. */
export const usesAI = (model: { provider: string }) => model.provider !== 'builtin';
