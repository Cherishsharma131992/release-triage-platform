import type { Assessment, ReleaseHealth } from '../api';
import { healthAfterRevalidation, policyUsesAfterRerun } from '../../../contracts/health';

export function HealthPanel({ a }: { a: Assessment }) {
  const after = healthAfterRevalidation(a);
  const usesAfter = policyUsesAfterRerun(a);
  const used = ' · used by release policy';
  return (
    <section className="card">
      <h3>Release health</h3>
      <HealthBlock title={`Automation run (before Playwright MCP)${usesAfter ? '' : used}`} h={a.health} testId="health-before" />
      <HealthBlock title={`After Playwright MCP re-runs${usesAfter ? used : ''}`} h={after.health} testId="health-after" />
      <p className="muted small" data-testid="health-after-note">
        {after.rerun === 0
          ? 'No failures were re-run through Playwright MCP, so health is unchanged.'
          : `${after.rerun} failure(s) re-run through Playwright MCP: ${after.recovered} passed on re-run (counted as passed), ` +
            `${after.rerun - after.recovered} still failing.`}{' '}
        {usesAfter
          ? 'The release criteria (pass rate and risk score) use the health after the Playwright MCP re-runs.'
          : "The release policy's pass-rate rule uses the automation run."}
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
