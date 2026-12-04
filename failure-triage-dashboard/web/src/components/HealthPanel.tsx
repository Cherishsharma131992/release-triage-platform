import type { Assessment, ReleaseHealth } from '../api';

/**
 * Health once the Playwright MCP re-runs are taken into account: a failure that passed on re-run
 * (NOT_REPRODUCED) counts as passed. Failures that reproduced, were intermittent or were not re-run
 * (e.g. a known defect) stay as they were.
 */
function healthAfterRevalidation(a: Assessment) {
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

export function HealthPanel({ a }: { a: Assessment }) {
  const after = healthAfterRevalidation(a);
  return (
    <section className="card">
      <h3>Release health</h3>
      <HealthBlock title="Automation run (before Playwright MCP)" h={a.health} testId="health-before" />
      <HealthBlock title="After Playwright MCP re-runs" h={after.health} testId="health-after" />
      <p className="muted small" data-testid="health-after-note">
        {after.rerun === 0
          ? 'No failures were re-run through Playwright MCP, so health is unchanged.'
          : `${after.rerun} failure(s) re-run through Playwright MCP: ${after.recovered} passed on re-run (counted as passed), ` +
            `${after.rerun - after.recovered} still failing.`}{' '}
        The release policy's pass-rate rule uses the automation run.
      </p>
      <p className="muted small">
        {a.execution.triggeredBy} · {a.execution.ciJobUrl && <a href={a.execution.ciJobUrl} target="_blank" rel="noreferrer">CI run</a>}
      </p>
      <div className="integrations">
        {a.integrations.map((i) => (
          <span key={i.adapter} className={`pill int-${i.status}`} title={i.message ?? ''}>
            {i.name}: {i.status}
          </span>
        ))}
      </div>
    </section>
  );
}

function HealthBlock({ title, h, testId }: { title: string; h: ReleaseHealth; testId: string }) {
  const seg = (n: number) => `${h.total ? (n / h.total) * 100 : 0}%`;
  return (
    <div className="health-block" data-testid={testId}>
      <h4>{title}</h4>
      <div className="kpis">
        <Kpi label="Total tests" value={h.total} />
        <Kpi label="Passed" value={h.passed} tone="good" />
        <Kpi label="Failed / broken" value={h.failed + h.broken} tone="bad" />
        <Kpi label="Skipped" value={h.skipped} />
        <Kpi label="Pass rate" value={`${h.passRate}%`} tone={h.passRate >= 95 ? 'good' : h.passRate >= 90 ? 'warn' : 'bad'} />
      </div>
      <div className="stack">
        <div className="good-bg" style={{ width: seg(h.passed) }} title={`Passed ${h.passed}`} />
        <div className="bad-bg" style={{ width: seg(h.failed) }} title={`Failed ${h.failed}`} />
        <div className="warn-bg" style={{ width: seg(h.broken) }} title={`Broken ${h.broken}`} />
        <div className="muted-bg" style={{ width: seg(h.skipped) }} title={`Skipped ${h.skipped}`} />
      </div>
    </div>
  );
}

export function Kpi({ label, value, tone }: { label: string; value: string | number; tone?: 'good' | 'bad' | 'warn' }) {
  return (
    <div className={`kpi ${tone ?? ''}`}>
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
    </div>
  );
}
