import type { DefectCreateOptions, Execution, ExecutionSummary, JiraIssue, NewDefectDraft, TestCase, Attachment } from './domain';
import type { AppEnvironment } from './environments';

export interface HealthCheckResult {
  ok: boolean;
  message?: string;
  /** Usable, but not fully (e.g. TestRail down, its local copy used): shown as degraded with the message. */
  degraded?: boolean;
}

export interface AdapterBase {
  readonly name: string;
  readonly adapter: string;
  healthCheck(): Promise<HealthCheckResult>;
}

/** Automation results source (e.g. Allure). */
export interface AutomationResultsAdapter extends AdapterBase {
  listExecutions(): Promise<ExecutionSummary[]>;
  getExecution(executionId: string): Promise<Execution>;
}

/** Test case management (e.g. Zephyr Scale). */
export interface TestCaseManagementAdapter extends AdapterBase {
  getTestCases(keys: string[]): Promise<TestCase[]>;
}

export interface JiraSearchQuery {
  text: string;
  testCaseKey: string | null;
  components: string[];
  openOnly: boolean;
}

/** Defect tracker (e.g. Jira Cloud). */
export interface DefectTrackerAdapter extends AdapterBase {
  getIssues(keys: string[]): Promise<JiraIssue[]>;
  searchIssues(query: JiraSearchQuery): Promise<JiraIssue[]>;
  /** Issue creation is optional: trackers that cannot create issues leave both out. */
  createOptions?(): Promise<DefectCreateOptions>;
  createIssue?(draft: NewDefectDraft, attachments?: DefectAttachment[]): Promise<CreatedDefect>;
  /** Adds a plain-text comment to an issue (optional). */
  addComment?(issueKey: string, text: string): Promise<AddedComment>;
  /** Moves a closed (Done) issue back to an open status and returns it as it is now (optional). */
  reopenIssue?(issueKey: string): Promise<JiraIssue>;
}

export interface AddedComment {
  id: string;
  url: string;
}

export interface DefectAttachment {
  name: string;
  contentType: string;
  data: Buffer;
}

export interface CreatedDefect {
  issue: JiraIssue;
  /** Number of attachments the tracker accepted. */
  attached: number;
  /** Set when the issue was created but some attachments could not be uploaded. */
  warning?: string;
}

export interface RevalidationRequest {
  executionId: string;
  testCase: TestCase;
  attempt: number;
  originalErrorMessage: string | null;
  originalStackTrace: string | null;
  /** The run's environment (e.g. develop, staging): re-runs open that environment's application URL. */
  environment?: string | null;
}

export interface RevalidationRun {
  status: 'passed' | 'failed';
  durationMs: number;
  errorMessage: string | null;
  stackTrace: string | null;
  attachments: Attachment[];
}

/** Targeted re-execution (e.g. Playwright MCP). Throws when the run itself could not be executed. */
export interface RevalidationEnvironmentUrl {
  environment: AppEnvironment;
  label: string;
  url: string | null;
  /** Why re-runs for this environment cannot start (no URL configured, or it does not name the environment). */
  problem: string | null;
}

export interface RevalidationAdapter extends AdapterBase {
  runTestCase(request: RevalidationRequest): Promise<RevalidationRun>;
  /** Why this test case cannot be re-run for the environment (e.g. a URL outside it), checked before any attempt; null when it can. */
  preflight?(testCase: TestCase, environment: string | null): string | null;
  /** The application URL re-runs use for each selectable environment. */
  environmentUrls?(): RevalidationEnvironmentUrl[];
}

export interface Adapters {
  results: AutomationResultsAdapter;
  testCases: TestCaseManagementAdapter;
  defects: DefectTrackerAdapter;
  revalidation: RevalidationAdapter;
}

export interface StoredArtifact {
  id: string;
  name: string;
  contentType: string;
  content: string;
  /** Binary artifacts (e.g. PNG screenshots) are stored base64-encoded. */
  encoding?: 'utf8' | 'base64';
}

/** Where adapters store evidence (screenshots, traces, logs) for the dashboard. */
export interface ArtifactSink {
  putArtifact(artifact: StoredArtifact): void;
}
