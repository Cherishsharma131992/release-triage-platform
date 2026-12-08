import type { Assessment, ReleaseHealth } from './domain';

/**
 * Health once the Playwright MCP re-runs are taken into account: a failure that passed on re-run
 * (NOT_REPRODUCED) counts as passed. Failures that reproduced, were intermittent or were not re-run
 * (e.g. a known defect) stay as they were. Shared by the dashboard and the PDF report.
 */
export function healthAfterRevalidation(a: Assessment): { health: ReleaseHealth; rerun: number; recovered: number } {
  const h = a.health;
  const rerun = a.failures.filter((f) => f.validation.attempts.length > 0);
  const recovered = rerun.filter((f) => f.validation.status === 'NOT_REPRODUCED');
  const failed = h.failed - recovered.filter((f) => f.status === 'failed').length;
  const broken = h.broken - recovered.filter((f) => f.status === 'broken').length;
  const passed = h.passed + (h.failed - failed) + (h.broken - broken);
  const health: ReleaseHealth = {
    ...h,
    passed,
    failed,
    broken,
    passRate: h.executed ? Math.round((passed / h.executed) * 1000) / 10 : 0,
  };
  return { health, rerun: rerun.length, recovered: recovered.length };
}
