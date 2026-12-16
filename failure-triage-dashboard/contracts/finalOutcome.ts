import { isManuallyVerified, passedInPlaywrightMcp, type Assessment, type FailureRecord } from './domain';

export type FinalOutcomeKey = 'automation' | 'playwrightMcp' | 'manuallyVerified' | 'waived' | 'pending' | 'skipped';

export interface FinalOutcomeSlice {
  key: FinalOutcomeKey;
  label: string;
  count: number;
  /** Test case IDs in this slice (empty for the automation passes and skipped tests, which are not listed). */
  ids: string[];
  /** Categorical slot colour (fixed order, validated for colour-vision deficiency). */
  color: string;
}

export interface FinalOutcome {
  total: number;
  slices: FinalOutcomeSlice[];
}

const id = (f: FailureRecord) => f.testCaseKey ?? f.testName;

/**
 * Final outcome of every test case in the execution, each counted once, for the "final outcome" pie of the
 * dashboard and the PDF report. A failure takes the first group that applies: passed on its Playwright MCP
 * re-run, manually verified, waived (approved business waiver on its Jira defect), otherwise pending review.
 * Skipped tests get their own slice only when there are any.
 */
export function finalOutcome(a: Pick<Assessment, 'health' | 'failures'>): FinalOutcome {
  const mcp: FailureRecord[] = [];
  const manual: FailureRecord[] = [];
  const waived: FailureRecord[] = [];
  const pending: FailureRecord[] = [];
  for (const f of a.failures) {
    if (passedInPlaywrightMcp(f)) mcp.push(f);
    else if (isManuallyVerified(f)) manual.push(f);
    else if (f.waiver) waived.push(f);
    else pending.push(f);
  }
  const slices: FinalOutcomeSlice[] = [
    { key: 'automation', label: 'Passed in automation', count: a.health.passed, ids: [], color: '#257de0' },
    { key: 'playwrightMcp', label: 'Passed in Playwright MCP', count: mcp.length, ids: mcp.map(id), color: '#f47230' },
    { key: 'manuallyVerified', label: 'Manually verified and passed', count: manual.length, ids: manual.map(id), color: '#00b894' },
    { key: 'waived', label: 'Waived off (existing bug)', count: waived.length, ids: waived.map(id), color: '#f2a600' },
    { key: 'pending', label: 'Pending review', count: pending.length, ids: pending.map(id), color: '#ee7fac' },
  ];
  if (a.health.skipped > 0) slices.push({ key: 'skipped', label: 'Skipped', count: a.health.skipped, ids: [], color: '#a3a3a3' });
  return { total: slices.reduce((n, s) => n + s.count, 0), slices };
}

export interface DonutSegment {
  slice: FinalOutcomeSlice;
  /** Percentage of the total, 0–100. */
  percent: number;
  /** stroke-dasharray / stroke-dashoffset for a circle with pathLength="100" (2-unit surface gap between segments). */
  dashArray: string;
  dashOffset: number;
}

/** Donut segments (non-empty slices only) drawn as dashed circle strokes, so a 100% slice needs no special case. */
export function donutSegments(outcome: FinalOutcome): DonutSegment[] {
  const shown = outcome.slices.filter((s) => s.count > 0);
  const gap = shown.length > 1 ? 0.8 : 0;
  let start = 0;
  return shown.map((slice) => {
    const percent = (slice.count / outcome.total) * 100;
    const length = Math.max(percent - gap, 0.4);
    const seg = { slice, percent, dashArray: `${length.toFixed(3)} ${(100 - length).toFixed(3)}`, dashOffset: -start };
    start += percent;
    return seg;
  });
}

/** "42 (84%)" */
export const sliceFigure = (count: number, total: number): string =>
  `${count} (${total ? Math.round((count / total) * 100) : 0}%)`;
