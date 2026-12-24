import type { Assessment, ReleaseHealth } from '../api';
import { healthAfterRevalidation, policyUsesAfterRerun } from '../../../contracts/health';
import { Collapsible } from './Collapsible';
import { HealthTrend } from './HealthTrend';

export function HealthPanel({ a, open, onToggle, onOpenReport }: { a: Assessment; open: boolean; onToggle: () => void; onOpenReport?: (assessmentId: string) => void }) {
  const after = healthAfterRevalidation(a);
  const usesAfter = policyUsesAfterRerun(a);
  const used = ' · used by release policy';
  // The figures the release policy uses.
  const h = usesAfter ? after.health : a.health;
  const summary = `${h.passRate}% pass rate${usesAfter ? ' after Playwright MCP' : ''} · ${h.failed + h.broken} of ${h.total} failed`;
  return (
    <Collapsible id="health" title="Release health" summary={summary} open={open} onToggle={onToggle}>
      <HealthBlock title={`Automation run (before Playwright MCP)${usesAfter ? '' : used}`} h={a.health} testId="health-before" />
      <HealthBlock title={`After Playwright MCP re-runs${usesAfter ? used : ''}`} h={after.health} testId="health-after" />
      {open && <HealthTrend a={a} onOpen={onOpenReport} />}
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
    </Collapsible>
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
