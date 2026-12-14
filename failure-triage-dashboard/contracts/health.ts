import type { Assessment, FailureRecord, ReleaseHealth } from './domain';

export interface HealthAfterRevalidation {
  health: ReleaseHealth;
  /** Failures re-run through Playwright MCP. */
  rerun: number;
  /** Re-run failures that passed (NOT_REPRODUCED), counted as passed. */
  recovered: number;
}

/**
 * Health once the Playwright MCP re-runs are taken into account: a failure that passed on re-run
 * (NOT_REPRODUCED) counts as passed. Failures that reproduced, were intermittent or were not re-run
 * (e.g. a known defect) stay as they were. Used by the release policy, the dashboard and the PDF report.
 */
export function healthAfterRerun(h: ReleaseHealth, failures: Pick<FailureRecord, 'status' | 'validation'>[]): HealthAfterRevalidation {
  const rerun = failures.filter((f) => (f.validation.attempts?.length ?? 0) > 0);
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

/** True when the release policy judged the after-MCP pass rate (assessments saved before this was recorded used the automation run). */
export const policyUsesAfterRerun = (a: Assessment): boolean => a.decision.passRateBasis === 'AFTER_REVALIDATION';

/** One sentence on which pass rate the release criteria used, for the health card and the PDF. */
export function policyPassRateNote(a: Assessment): string {
  const d = a.decision;
  const extras = [
    d.waivedCountedAsPassed ? `${d.waivedCountedAsPassed} waived failure(s) (approved business waiver)` : null,
    d.manuallyVerifiedCountedAsPassed ? `${d.manuallyVerifiedCountedAsPassed} manually verified failure(s)` : null,
  ].filter(Boolean).join(' and ');
  if (!policyUsesAfterRerun(a)) {
    return extras
      ? `The release policy's pass-rate rule uses the automation run, with ${extras} counted as passed: ${d.passRate}%.`
      : "The release policy's pass-rate rule uses the automation run.";
  }
  return extras
    ? `The release criteria use the health after the Playwright MCP re-runs, with ${extras} also counted as passed: pass rate ${d.passRate}%.`
    : 'The release criteria (pass rate and risk score) use the health after the Playwright MCP re-runs.';
}

export const healthAfterRevalidation = (a: Assessment): HealthAfterRevalidation => healthAfterRerun(a.health, a.failures);
