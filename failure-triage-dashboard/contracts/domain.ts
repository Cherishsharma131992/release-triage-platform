/** Name of the utility, shown on every page (dashboard, About page, PDF report) and in Jira texts it writes. */
export const APP_NAME = 'AI-Powered Automation Failure Triage & Release Decision Platform';

export type TestStatus = 'passed' | 'failed' | 'broken' | 'skipped';

export type AttachmentKind = 'screenshot' | 'log' | 'trace' | 'video' | 'other';

export interface Attachment {
  id: string;
  name: string;
  contentType: string;
  kind: AttachmentKind;
}

export interface ExecutionSummary {
  executionId: string;
  release: string;
  build: string;
  environment: string;
  startedAt: string;
  finishedAt: string;
  triggeredBy: string;
  ciJobUrl: string | null;
}

export interface TestResult {
  resultId: string;
  testCaseKey: string | null;
  name: string;
  fullName: string;
  status: TestStatus;
  scriptPath: string | null;
  errorMessage: string | null;
  stackTrace: string | null;
  durationMs: number;
  attachments: Attachment[];
  labels: Record<string, string>;
}

export interface Execution extends ExecutionSummary {
  results: TestResult[];
}

export type TestCasePriority = 'Critical' | 'High' | 'Normal' | 'Low';

export interface TestStep {
  index: number;
  action: string;
  expected: string;
}

export interface TestCase {
  key: string;
  name: string;
  objective: string;
  component: string;
  priority: TestCasePriority;
  businessCritical: boolean;
  steps: TestStep[];
  automationScript: string;
  playwrightRevalidationApproved: boolean;
  labels: string[];
  /** Link to the test case in the test case management tool (set by the TestRail adapter). */
  url?: string | null;
}

export type JiraStatusCategory = 'To Do' | 'In Progress' | 'Done';
export type JiraSeverity = 'Blocker' | 'Critical' | 'Major' | 'Minor' | 'Trivial';
export type JiraPriority = 'Highest' | 'High' | 'Medium' | 'Low' | 'Lowest';

export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  statusCategory: JiraStatusCategory;
  severity: JiraSeverity;
  priority: JiraPriority;
  components: string[];
  labels: string[];
  affectsVersions: string[];
  fixVersions: string[];
  linkedTestCases: string[];
  created: string;
  updated: string;
  resolutionDate: string | null;
  url: string;
}

export interface Waiver {
  id: string;
  jiraKey: string;
  release: string;
  approvedBy: string;
  approverRole: string;
  approvedAt: string;
  expiresAt: string;
  justification: string;
}

/**
 * KNOWN_OPEN_DEFECT: the failure matches an open Jira defect (earlier link, test case label or text match).
 * NEW_WITH_JIRA is no longer produced; it only appears in assessments saved before it was merged into KNOWN_OPEN_DEFECT.
 */
export type FailureCategory = 'KNOWN_OPEN_DEFECT' | 'NEW_WITH_JIRA' | 'NEW_NO_JIRA';

/** Category as shown today: older assessments' NEW_WITH_JIRA counts as a known open defect. */
export const displayCategory = (c: FailureCategory): Exclude<FailureCategory, 'NEW_WITH_JIRA'> => (c === 'NEW_WITH_JIRA' ? 'KNOWN_OPEN_DEFECT' : c);

/** The Playwright MCP re-run passed (failure not reproduced): the policy already counts it as passed. */
export const passedInPlaywrightMcp = (f: Pick<FailureRecord, 'validation'>): boolean =>
  (f.validation.attempts?.length ?? 0) > 0 && f.validation.status === 'NOT_REPRODUCED';

/**
 * Playwright MCP re-ran the test case and reproduced an application defect: the bug is confirmed, so the failure
 * needs a Jira bug (reported or still to report), not human validation.
 */
export const bugVerifiedByPlaywrightMcp = (f: Pick<FailureRecord, 'validation' | 'finalAnalysis'>): boolean =>
  (f.validation.attempts?.length ?? 0) > 0 && f.validation.status === 'REPRODUCED' && f.finalAnalysis.classification === 'APPLICATION_DEFECT';

/** New application defect, reproduced by the Playwright MCP re-run, not reported yet: it should be reported in Jira. */
export const needsBugReport = (f: Pick<FailureRecord, 'category' | 'validation' | 'finalAnalysis' | 'reportedDefect'>): boolean =>
  !f.reportedDefect && f.category === 'NEW_NO_JIRA' && f.finalAnalysis.classification === 'APPLICATION_DEFECT' && f.validation.status === 'REPRODUCED';

/** A bug to report that matches a closed Jira bug: the dashboard offers "Reopen existing bug" next to "Report new bug in Jira". */
export const canReopenDefect = (f: Pick<FailureRecord, 'category' | 'validation' | 'finalAnalysis' | 'reportedDefect' | 'closedDefect'>): boolean =>
  needsBugReport(f) && !!f.closedDefect;

/** New failure (no Jira) classified as an environment issue (service down, network, configuration). */
export const isEnvironmentIssue = (f: Pick<FailureRecord, 'category' | 'finalAnalysis'>): boolean =>
  f.category === 'NEW_NO_JIRA' && f.finalAnalysis.classification === 'ENVIRONMENT';

/**
 * New environment issue that did not pass in the Playwright MCP re-run, not reported yet: it can be reported in Jira
 * (for the team that owns the environment). It does not block the release by itself the way an unreported product bug does.
 */
export const canReportEnvironmentIssue = (f: Pick<FailureRecord, 'category' | 'validation' | 'finalAnalysis' | 'reportedDefect'>): boolean =>
  !f.reportedDefect && isEnvironmentIssue(f) && !passedInPlaywrightMcp(f);

/** "Report bug in Jira" is offered: a reproduced application defect, or an environment issue. */
export const canReportDefect = (f: Pick<FailureRecord, 'category' | 'validation' | 'finalAnalysis' | 'reportedDefect'>): boolean =>
  needsBugReport(f) || canReportEnvironmentIssue(f);

/**
 * Only new failures without a Jira defect can be marked as manually verified, and not when the Playwright MCP
 * re-run already passed (counted as passed) or reproduced an application defect (report the bug instead).
 * Environment issues are not verified by hand either: the Playwright MCP re-run checks them (it passes once the
 * environment is back), and an environment issue that remains is reported in Jira.
 */
export const canManuallyVerify = (f: Pick<FailureRecord, 'category' | 'validation' | 'finalAnalysis' | 'reportedDefect'>): boolean =>
  f.category === 'NEW_NO_JIRA' && !passedInPlaywrightMcp(f) && !needsBugReport(f) && f.finalAnalysis.classification !== 'ENVIRONMENT';

/** True when a person marked this (new, no Jira) failure as manually verified. */
export const isManuallyVerified = (f: Pick<FailureRecord, 'category' | 'validation' | 'finalAnalysis' | 'reportedDefect' | 'manualVerification'>): boolean =>
  canManuallyVerify(f) && !!f.manualVerification;

/**
 * Paragraphs of older (saved) explanations that are no longer shown: policy-engine footers, "all criteria passed",
 * and the blockers / outstanding validation / waiver lists (shown separately next to the explanation).
 */
const EXPLANATION_FOOTERS = [
  /^The decision was computed by the deterministic policy engine\b/,
  /^\(Decision computed by policy .*\)$/,
  /^All \d+ release criteria of .* passed\.$/,
  /^Release blockers: /,
  /^Outstanding validation: /,
  /^Accepted risks \(approved waivers\): /,
];

/** The decision explanation as display paragraphs (bullet markers stripped, policy-engine footers of saved assessments left out). */
export function explanationParagraphs(explanation: string): string[] {
  return explanation
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/^[-*•]\s+/, ''))
    .filter((p) => p && !EXPLANATION_FOOTERS.some((re) => re.test(p)));
}

/**
 * Decision-explanation line naming the test cases a person marked as manually verified (null when there are none).
 * Built from the data, not by the AI, so the IDs are always complete.
 */
export function manuallyVerifiedNote(failures: FailureRecord[]): string | null {
  const ids = failures.filter(isManuallyVerified).map((f) => f.testCaseKey ?? f.testName);
  return ids.length
    ? `Manually verified test cases (${ids.length}): ${ids.join(', ')}. They count as passed in the release criteria and add no risk.`
    : null;
}

/** Known open defects, including NEW_WITH_JIRA failures of assessments saved before the categories were merged. */
export const knownOpenDefectCount = (c: CategoryCounts): number => c.knownOpenDefects + (c.newWithJira ?? 0);

export type FailureClassification =
  | 'APPLICATION_DEFECT'
  | 'AUTOMATION_SCRIPT'
  | 'ENVIRONMENT'
  | 'TEST_DATA'
  | 'TIMING_SYNC'
  | 'FLAKY'
  | 'INCONCLUSIVE';

export const FAILURE_CLASSIFICATIONS: FailureClassification[] = [
  'APPLICATION_DEFECT',
  'AUTOMATION_SCRIPT',
  'ENVIRONMENT',
  'TEST_DATA',
  'TIMING_SYNC',
  'FLAKY',
  'INCONCLUSIVE',
];

export type Recurrence = 'NEW' | 'RECURRING' | 'REGRESSION_OF_RESOLVED';

export type ReproductionStatus =
  | 'REPRODUCED'
  | 'INTERMITTENT'
  | 'NOT_REPRODUCED'
  | 'DIFFERENT_FAILURE'
  | 'INCONCLUSIVE'
  | 'NOT_ELIGIBLE'
  | 'NOT_REQUIRED';

export type ReleaseImpact = 'BLOCKING' | 'HIGH' | 'MEDIUM' | 'LOW';
export type Decision = 'GO' | 'NO_GO' | 'HOLD';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Fingerprint {
  signature: string;
  fingerprint: string;
  errorType: string;
  normalizedMessage: string;
  topFrames: string[];
}

export type HistoricalMatchType = 'EXACT_FINGERPRINT' | 'SIMILAR_ERROR' | 'SAME_SIGNATURE_OTHER_TEST';

export interface HistoricalMatch {
  executionId: string;
  release: string;
  build: string;
  executedAt: string;
  testCaseKey: string | null;
  matchType: HistoricalMatchType;
  similarity: number;
  jiraKey: string | null;
  classification: FailureClassification | null;
}

export interface HistoryAnalysis {
  seenBefore: boolean;
  occurrences: number;
  firstSeenRelease: string | null;
  lastSeenRelease: string | null;
  matches: HistoricalMatch[];
  linkedJiraKeys: string[];
  previousClassifications: Partial<Record<FailureClassification, number>>;
}

/** `AI_SEMANTIC`: found by the optional AI (same meaning, different words), when the word-based match found nothing. */
export type JiraMatchMethod = 'HISTORICAL_LINK' | 'TEST_CASE_LINK' | 'SEMANTIC' | 'AI_SEMANTIC';

export interface JiraMatch {
  issue: JiraIssue;
  score: number;
  method: JiraMatchMethod;
  reasons: string[];
}

export interface ModelInfo {
  provider: string;
  model: string;
  version: string;
}

export interface AIClassification {
  classification: FailureClassification;
  confidence: number;
  rootCause: string;
  reasoning: string[];
  signals: string[];
  recommendedAction: string;
  analyzedBy: ModelInfo;
  analyzedAt: string;
}

export interface ValidationAttempt {
  attempt: number;
  status: 'passed' | 'failed' | 'error';
  durationMs: number;
  errorMessage: string | null;
  signature: string | null;
  similarityToOriginal: number | null;
  attachments: Attachment[];
  executedAt: string;
}

export interface ValidationResult {
  eligible: boolean;
  status: ReproductionStatus;
  attempts: ValidationAttempt[];
  summary: string;
}

export interface FailureRecord {
  id: string;
  resultId: string;
  testCaseKey: string | null;
  testName: string;
  status: TestStatus;
  component: string;
  businessCritical: boolean;
  testPriority: TestCasePriority | null;
  testCase: TestCase | null;
  scriptPath: string | null;
  errorMessage: string | null;
  stackTrace: string | null;
  attachments: Attachment[];
  fingerprint: Fingerprint;
  category: FailureCategory;
  recurrence: Recurrence;
  history: HistoryAnalysis;
  jira: JiraMatch | null;
  waiver: Waiver | null;
  initialAnalysis: AIClassification;
  validation: ValidationResult;
  finalAnalysis: AIClassification;
  releaseImpact: ReleaseImpact;
  riskContribution: number;
  potentialGenuineDefect: boolean;
  /** Bug raised in the defect tracker from the dashboard for this failure (absent until reported). */
  reportedDefect?: ReportedDefect | null;
  /**
   * A closed (Done) Jira bug that matches this new failure (same test case, earlier link, or same error): the bug is
   * back, so the dashboard offers to reopen it besides reporting a new one. Only set for new failures without an open Jira.
   */
  closedDefect?: JiraMatch | null;
  /** Comments added to the matched Jira defect from the dashboard (e.g. "re-occurred in release X"). */
  jiraComments?: DefectComment[];
  /** Set when a person verified this test case manually (new failures without Jira): the release policy treats it as passed. */
  manualVerification?: ManualVerification | null;
  /** Advisory review by the AI ("Validate using AI"); it never changes the classification or the release decision. */
  aiReview?: AiReview | null;
  /**
   * The business decided not to waive this failure's Jira defect ("Record waiver: No"): it must be fixed before the
   * release (release policy: NO-GO). Set on every failure of that defect; a waiver recorded later takes precedence.
   */
  waiverDeclined?: WaiverDeclined | null;
}

/** "Record waiver: No" for a Jira defect. */
export interface WaiverDeclined {
  declinedAt: string;
}

/** The failure's Jira defect is not waived and the business declined a waiver: it must be fixed. */
export const isWaiverDeclined = (f: Pick<FailureRecord, 'waiver' | 'waiverDeclined'>): boolean => !f.waiver && !!f.waiverDeclined;

/** What the AI concluded about a failure the re-run could not settle (different failure / inconclusive). */
export interface AiReview {
  verdict: FailureClassification;
  confidence: number;
  /** The issue, in a sentence or two. */
  issue: string;
  nextSteps: string[];
  model: string;
  reviewedAt: string;
}

/** "Validate using AI" is offered when the Playwright MCP re-run failed differently or the failure is inconclusive. */
export function canAiReview(f: FailureRecord): boolean {
  return f.validation.status === 'DIFFERENT_FAILURE' || f.validation.status === 'INCONCLUSIVE' || f.finalAnalysis.classification === 'INCONCLUSIVE';
}

/** AI on/off switch and whether the AI provider is ready. */
export interface AiStatus {
  enabled: boolean;
  /** An API key is set and the provider accepted it. */
  ready: boolean;
  /** e.g. "OpenRouter". */
  provider: string;
  baseUrl: string;
  model: string;
  /** Why the AI is not ready (no API key, key rejected, provider unreachable). */
  message: string | null;
}

/** A person checked the test case by hand and it works: the failure is not a product problem for this release. */
export interface ManualVerification {
  verifiedAt: string;
}

/** A comment added to a Jira defect from the dashboard. */
export interface DefectComment {
  /** Comment id in the defect tracker. */
  id: string;
  issueKey: string;
  text: string;
  url: string;
  addedAt: string;
}

/** Predefined comment offered for a Jira defect (editable before sending). */
export interface CommentTemplate {
  id: string;
  label: string;
  text: string;
}

export interface ReportedDefect {
  key: string;
  url: string;
  summary: string;
  issueType: string;
  reportedAt: string;
  attachments: number;
  /** REOPENED: an existing closed (Done) bug was reopened from the dashboard instead of reporting a new one. Absent: created. */
  action?: 'CREATED' | 'REOPENED';
}

/** Bug report filled in on the dashboard. Description is plain text: "## " headings, "- " bullets, ``` code blocks. */
export interface NewDefectDraft {
  project: string;
  issueType: string;
  summary: string;
  description: string;
  priority: JiraPriority | null;
  labels: string[];
  components: string[];
  affectsVersions: string[];
}

/** What the defect tracker accepts when creating an issue (live Jira: read from its create metadata). */
export interface DefectCreateOptions {
  tracker: string;
  projects: string[];
  issueTypes: string[];
  priorities: JiraPriority[];
  /** Optional fields the project accepts. */
  fields: { priority: boolean; labels: boolean; components: boolean; affectsVersions: boolean; attachments: boolean };
}

export interface CriterionResult {
  ruleId: string;
  name: string;
  description: string;
  mandatory: boolean;
  passed: boolean;
  outcomeIfFailed: Exclude<Decision, 'GO'>;
  details: string;
  evidence: string[];
  policyRef: string;
}

export interface PolicyRef {
  name: string;
  version: string;
  hash: string;
}

/** Which pass rate the release policy judged. */
export type PassRateBasis = 'AFTER_REVALIDATION' | 'AUTOMATION_RUN';

/** A test case (or Jira defect) in a blocker / outstanding-validation group. */
export interface DecisionItem {
  /** Test case key (e.g. C56) or Jira key. */
  id: string;
  /** Shown on hover: the test case name (and defect summary / details). */
  title: string;
  url?: string | null;
}

/** Failures that block or hold the release for the same reason, listed together. */
export interface DecisionGroup {
  reason: string;
  items: DecisionItem[];
}

/** "reason: C56, C57" (just the reason when there are no items, e.g. the pass-rate rule). */
export const decisionGroupText = (g: DecisionGroup): string =>
  g.items.length ? `${g.reason}: ${g.items.map((i) => i.id).join(', ')}` : g.reason;

export interface ReleaseDecision {
  decision: Decision;
  riskScore: number;
  riskLevel: RiskLevel;
  /** Pass rate the policy used (absent in assessments saved before this was recorded: those used the automation run). */
  passRate?: number;
  passRateBasis?: PassRateBasis;
  /** Failures with an approved waiver that the pass rate counted as passed. */
  waivedCountedAsPassed?: number;
  /** Manually verified failures (new, no Jira) that the pass rate counted as passed. */
  manuallyVerifiedCountedAsPassed?: number;
  criteria: CriterionResult[];
  /** Key release blockers, one line per group of failures with the same reason ("reason: C56, C57"). */
  blockers: string[];
  outstandingValidations: string[];
  /** The same lists as groups, so the dashboard can show each test case / defect with its summary on hover (absent in older assessments). */
  blockerGroups?: DecisionGroup[];
  outstandingGroups?: DecisionGroup[];
  acceptedRisks: string[];
  businessCriticalImpacted: string[];
  explanation: string;
  policy: PolicyRef;
}

export interface ReleaseHealth {
  total: number;
  passed: number;
  failed: number;
  broken: number;
  skipped: number;
  executed: number;
  passRate: number;
}

export interface CategoryCounts {
  knownOpenDefects: number;
  /** Only in assessments saved before "new with Jira" was merged into known open defects. */
  newWithJira?: number;
  newWithoutJira: number;
  potentialGenuineDefects: number;
  automationOrFlaky: number;
  environment: number;
  testData: number;
  inconclusive: number;
}

export interface ValidationSummary {
  selected: number;
  notEligible: number;
  reproduced: number;
  intermittent: number;
  notReproduced: number;
  differentFailure: number;
  inconclusive: number;
  totalAttempts: number;
  passedAttempts: number;
  failedAttempts: number;
  erroredAttempts: number;
}

export interface DefectSummary {
  issue: JiraIssue;
  linkedTestCases: string[];
  failureIds: string[];
  category: FailureCategory;
  waiver: Waiver | null;
  /** "Record waiver: No": the business declined a waiver, the defect must be fixed. */
  waiverDeclined?: boolean;
  releaseImpact: ReleaseImpact;
}

export type IntegrationState = 'OK' | 'DEGRADED' | 'UNAVAILABLE';

export interface IntegrationStatus {
  name: string;
  adapter: string;
  status: IntegrationState;
  message: string | null;
}

export interface AuditInfo {
  model: ModelInfo;
  policy: PolicyRef;
  platformVersion: string;
  analysisStartedAt: string;
  analysisCompletedAt: string;
  durationMs: number;
  /** How many times Playwright MCP re-ran each eligible failure (chosen at upload, else the policy's `validation.attempts`). */
  mcpAttempts?: number;
}

export interface Assessment {
  id: string;
  createdAt: string;
  execution: ExecutionSummary;
  health: ReleaseHealth;
  failures: FailureRecord[];
  categoryCounts: CategoryCounts;
  validationSummary: ValidationSummary;
  defects: DefectSummary[];
  decision: ReleaseDecision;
  integrations: IntegrationStatus[];
  audit: AuditInfo;
  /** Jira ticket created from the "Scripts to Fix Report" (one per assessment). */
  scriptFixTicket?: ReportedDefect | null;
  /** Set by "Freeze report" once every review is done: the report is final and can no longer be changed. */
  frozen?: { frozenAt: string } | null;
}

/** The report was frozen: no more reviews, Jira actions, waivers or AI validation on it. */
export const isFrozen = (a: Pick<Assessment, "frozen">) => !!a.frozen;

export interface AssessmentListItem {
  id: string;
  executionId: string;
  release: string;
  build: string;
  environment: string;
  createdAt: string;
  decision: Decision;
  riskScore: number;
  passRate: number;
  policyVersion: string;
}

/** Steps of one assessment run, in order (reported live while an execution is being assessed). */
export const ASSESSMENT_STEPS = ['RESULTS', 'TEST_CASES', 'DEFECTS', 'TRIAGE', 'DECISION'] as const;
export type AssessmentStep = (typeof ASSESSMENT_STEPS)[number];

export interface AssessmentProgress {
  executionId: string;
  state: 'RUNNING' | 'DONE' | 'FAILED';
  /** Step currently running (or the step that failed); null once done. */
  step: AssessmentStep | null;
  /** Human-readable outcome / live status per step. */
  details: Partial<Record<AssessmentStep, string>>;
  startedAt: string;
  updatedAt: string;
  assessmentId: string | null;
  decision: Decision | null;
  error: string | null;
}

/** Outcome of validating Allure results uploaded through the dashboard. */
export interface UploadValidation {
  tests: number;
  passed: number;
  failed: number;
  broken: number;
  skipped: number;
  release: string;
  environment: string;
  build: string;
  /** Failed/broken tests without a test case link (Allure TMS link): they cannot be re-run through Playwright MCP. */
  failuresWithoutTestCase: string[];
  warnings: string[];
}
