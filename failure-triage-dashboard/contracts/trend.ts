/** Release health trend: the current report next to the earlier reports of the same environment. */
import type { Assessment, Decision } from './domain';
import { healthAfterRevalidation } from './health';

export interface TrendPoint {
  assessmentId: string;
  executionId: string;
  release: string;
  build: string;
  /** When the automation run finished. */
  executedAt: string;
  /** Pass rate of the automation run (before Playwright MCP). */
  passRate: number;
  /** Pass rate once failures that passed in the Playwright MCP re-run count as passed. */
  passRateAfterMcp: number;
  failed: number;
  total: number;
  decision: Decision;
  frozen: boolean;
  current: boolean;
}

export interface HealthTrend {
  environment: string;
  /** Oldest first, ending with the current report. */
  points: TrendPoint[];
}

export const TREND_MAX_POINTS = 10;

/**
 * The current report and up to `max - 1` earlier ones of the same environment, oldest first. Only the latest report
 * of each execution counts (a re-run assessment replaces the earlier one); reports of runs that finished after the
 * current one are left out.
 */
export function healthTrend(current: Assessment, all: Assessment[], max = TREND_MAX_POINTS): HealthTrend {
  const env = current.execution.environment;
  const cutoff = Date.parse(current.execution.finishedAt);
  const latest = new Map<string, Assessment>();
  for (const a of all) {
    if (a.execution.environment !== env || a.id === current.id) continue;
    if (a.execution.executionId === current.execution.executionId) continue;
    if (Date.parse(a.execution.finishedAt) > cutoff) continue;
    const seen = latest.get(a.execution.executionId);
    if (!seen || a.createdAt > seen.createdAt) latest.set(a.execution.executionId, a);
  }
  const older = [...latest.values()]
    .sort((x, y) => Date.parse(x.execution.finishedAt) - Date.parse(y.execution.finishedAt))
    .slice(-(max - 1));
  return { environment: env, points: [...older, current].map((a) => point(a, a.id === current.id)) };
}

function point(a: Assessment, current: boolean): TrendPoint {
  const after = healthAfterRevalidation(a).health;
  return {
    assessmentId: a.id,
    executionId: a.execution.executionId,
    release: a.execution.release,
    build: a.execution.build,
    executedAt: a.execution.finishedAt,
    passRate: a.health.passRate,
    passRateAfterMcp: after.passRate,
    failed: a.health.failed + a.health.broken,
    total: a.health.total,
    decision: a.decision.decision,
    frozen: !!a.frozen,
    current,
  };
}
