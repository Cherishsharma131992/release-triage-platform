/** Rows of the "Playwright MCP validation" table: shared by the dashboard and the PDF report. */
import { bugVerifiedByPlaywrightMcp, displayCategory, type FailureRecord } from './domain';

export type McpRowKey =
  | 'TOTAL'
  | 'KNOWN_OPEN'
  | 'NOT_APPROVED'
  | 'MCP_UNAVAILABLE'
  | 'EXECUTED'
  | 'PASSED'
  | 'BUG_VERIFIED'
  | 'ENVIRONMENT'
  | 'STILL_FAILING';

export interface McpRow {
  key: McpRowKey;
  label: string;
  /** Shown after the label, e.g. "[Not executed in Playwright MCP]". */
  note?: string;
  /** 0 = Total failures, 1 = its sub-categories, 2 = sub-categories of executed scenarios. */
  level: 0 | 1 | 2;
  items: FailureRecord[];
}

const NOT_EXECUTED = '[Not executed in Playwright MCP]';

/**
 * The table as a tree. Every failure is in exactly one level-1 row, so they add up to the total, and every executed
 * failure is in exactly one level-2 row, so they add up to the executed count. Rows with a count of 0 are left out.
 */
export function mcpValidationRows(failures: FailureRecord[]): McpRow[] {
  const executed = failures.filter((f) => f.validation.attempts.length > 0);
  const notRun = failures.filter((f) => f.validation.attempts.length === 0);
  const knownOpen = notRun.filter((f) => displayCategory(f.category) === 'KNOWN_OPEN_DEFECT');
  const notApproved = notRun.filter((f) => displayCategory(f.category) !== 'KNOWN_OPEN_DEFECT' && f.validation.status === 'NOT_ELIGIBLE');
  // New failures that could have been re-run but were not, e.g. because Playwright MCP was unavailable.
  const unavailable = notRun.filter((f) => !knownOpen.includes(f) && !notApproved.includes(f));
  const passed = executed.filter((f) => f.validation.status === 'NOT_REPRODUCED');
  const bugVerified = executed.filter((f) => f.validation.status !== 'NOT_REPRODUCED' && bugVerifiedByPlaywrightMcp(f));
  const failingOnRerun = executed.filter((f) => f.validation.status !== 'NOT_REPRODUCED' && !bugVerifiedByPlaywrightMcp(f));
  // Still failing on re-run and classified as an environment issue (service down, network, configuration).
  const environment = failingOnRerun.filter((f) => f.finalAnalysis.classification === 'ENVIRONMENT');
  const stillFailing = failingOnRerun.filter((f) => !environment.includes(f));

  const rows: McpRow[] = [
    { key: 'TOTAL', label: 'Total failures in Allure report', level: 0, items: failures },
    { key: 'KNOWN_OPEN', label: 'Test case IDs of known open defects', note: NOT_EXECUTED, level: 1, items: knownOpen },
    { key: 'NOT_APPROVED', label: 'Test case IDs and count of not approved for Playwright revalidation', note: NOT_EXECUTED, level: 1, items: notApproved },
    { key: 'MCP_UNAVAILABLE', label: 'Test case IDs and count of not re-run: Playwright MCP unavailable', note: NOT_EXECUTED, level: 1, items: unavailable },
    { key: 'EXECUTED', label: 'Test case IDs and count of executed scenarios in Playwright MCP', level: 1, items: executed },
    { key: 'PASSED', label: 'Test cases passed in manual execution from Playwright MCP', level: 2, items: passed },
    { key: 'BUG_VERIFIED', label: 'Bug verified by Playwright MCP', level: 2, items: bugVerified },
    { key: 'ENVIRONMENT', label: 'Environment issue identified by Playwright MCP', level: 2, items: environment },
    { key: 'STILL_FAILING', label: 'Test cases still failing and need human validation', level: 2, items: stillFailing },
  ];
  return rows.filter((r) => r.items.length > 0);
}
