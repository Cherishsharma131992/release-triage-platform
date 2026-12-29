import { useEffect, useState } from 'react';
import { api, type Assessment, type HealthTrend as Trend, type TrendPoint } from '../api';

/** Validated pair (light surface, colour-blind safe): the policy's pass rate is the solid line, the raw run dashed. */
const AFTER = '#2563eb';
const BEFORE = '#e0604b';

const W = 640;
const H = 230;
const M = { top: 26, right: 64, bottom: 44, left: 40 };
const plotW = W - M.left - M.right;
const plotH = H - M.top - M.bottom;

const fmt = (n: number) => `${n % 1 === 0 ? n : n.toFixed(1)}%`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const decisionLabel = (d: string) => d.replace('_', '-');

/**
 * Release health trend: pass rate of the automation run and after the Playwright MCP re-runs, for the current
 * report and the earlier reports of the same environment. Hover a report for details, click it to open it.
 */
export function HealthTrend({ a, onOpen }: { a: Assessment; onOpen?: (assessmentId: string) => void }) {
  const [trend, setTrend] = useState<Trend | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    let live = true;
    setError(null);
    api.healthTrend(a.id).then((t) => live && setTrend(t), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [a]);

  if (error) return <div className="trend"><h4>Pass rate trend</h4><p className="error-text small">{error}</p></div>;
  if (!trend) return <div className="trend"><h4>Pass rate trend</h4><p className="muted small">Loading…</p></div>;
  const pts = trend.points;
  if (pts.length < 2) {
    return (
      <div className="trend" data-testid="health-trend">
        <h4>Pass rate trend</h4>
        <p className="muted small">The trend appears once there is an earlier report for the {trend.environment} environment.</p>
      </div>
    );
  }

  const values = pts.flatMap((p) => [p.passRate, p.passRateAfterMcp]);
  const lo = Math.max(0, Math.floor((Math.min(...values) - 2) / 5) * 5);
  const hi = 100;
  const x = (i: number) => M.left + (pts.length === 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW);
  const y = (v: number) => M.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const tickStep = hi - lo <= 25 ? 5 : hi - lo <= 50 ? 10 : 20;
  const ticks = Array.from({ length: Math.floor((hi - lo) / tickStep) + 1 }, (_, i) => hi - i * tickStep).filter((t) => t >= lo);
  const path = (get: (p: TrendPoint) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(get(p)).toFixed(1)}`).join(' ');
  const step = pts.length > 1 ? plotW / (pts.length - 1) : plotW;

  const cur = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const delta = Math.round((cur.passRateAfterMcp - prev.passRateAfterMcp) * 10) / 10;
  const deltaText = delta === 0 ? 'no change' : `${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)} pts`;
  const h = hover === null ? null : pts[hover];

  return (
    <div className="trend" data-testid="health-trend">
      <div className="trend-head">
        <h4>Pass rate trend <span className="muted small">· {trend.environment} · last {pts.length} reports</span></h4>
        <span className={`trend-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`} data-testid="trend-delta"
          title={`Pass rate after Playwright MCP: ${fmt(cur.passRateAfterMcp)} now, ${fmt(prev.passRateAfterMcp)} in ${prev.build}`}>
          {deltaText} vs previous report
        </span>
      </div>
      <div className="trend-legend small">
        <span><i className="swatch" style={{ background: AFTER }} /> After Playwright MCP re-runs</span>
        <span><i className="swatch dashed" style={{ borderColor: BEFORE }} /> Automation run</span>
        <button className="btn ghost small" onClick={() => setTable((t) => !t)} data-testid="trend-table-toggle">
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {table ? (
        <table className="table small" data-testid="trend-table">
          <thead>
            <tr><th>Build</th><th>Executed</th><th>Automation run</th><th>After Playwright MCP</th><th>Failed in run</th><th>Decision</th></tr>
          </thead>
          <tbody>
            {[...pts].reverse().map((p) => (
              <tr key={p.assessmentId} className={p.current ? 'trend-current-row' : ''}>
                <td className="mono">{p.build}{p.current && <b> (current)</b>}</td>
                <td>{day(p.executedAt)}</td>
                <td>{fmt(p.passRate)}</td>
                <td>{fmt(p.passRateAfterMcp)}</td>
                <td>{p.failed} of {p.total}</td>
                <td><span className={`pill dec-${p.decision}`}>{decisionLabel(p.decision)}</span>{p.frozen && ' 🔒'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="trend-chart">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Pass rate trend over ${pts.length} reports; current ${fmt(cur.passRateAfterMcp)} after Playwright MCP`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={M.left + plotW} y1={y(t)} y2={y(t)} className="trend-grid" />
                <text x={M.left - 6} y={y(t) + 3} className="trend-axis" textAnchor="end">{Math.round(t)}%</text>
              </g>
            ))}
            {pts.map((p, i) => (
              <text key={p.assessmentId} x={x(i)} y={H - M.bottom + 16} className={`trend-axis ${p.current ? 'current' : ''}`} textAnchor="middle">
                {p.build.length > 14 ? `…${p.build.slice(-13)}` : p.build}
                <tspan x={x(i)} dy={12}>{p.current ? 'current' : day(p.executedAt)}</tspan>
              </text>
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + plotH} className="trend-cross" />}
            <path d={path((p) => p.passRate)} fill="none" stroke={BEFORE} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />
            <path d={path((p) => p.passRateAfterMcp)} fill="none" stroke={AFTER} strokeWidth={2} strokeLinejoin="round" />
            {pts.map((p, i) => (
              <g key={p.assessmentId}>
                <circle cx={x(i)} cy={y(p.passRate)} r={p.current ? 5 : 4} fill={BEFORE} stroke="#fff" strokeWidth={2} />
                <circle cx={x(i)} cy={y(p.passRateAfterMcp)} r={p.current ? 6 : 4} fill={AFTER} stroke="#fff" strokeWidth={2} />
              </g>
            ))}
            {/* Direct labels on the current report only. */}
            <text x={x(pts.length - 1) + 10} y={y(cur.passRateAfterMcp) + 4} className="trend-value">{fmt(cur.passRateAfterMcp)}</text>
            {Math.abs(y(cur.passRate) - y(cur.passRateAfterMcp)) > 12 && (
              <text x={x(pts.length - 1) + 10} y={y(cur.passRate) + 4} className="trend-value muted-value">{fmt(cur.passRate)}</text>
            )}
            {pts.map((p, i) => (
              <rect
                key={p.assessmentId}
                x={x(i) - step / 2}
                y={M.top - 10}
                width={step}
                height={plotH + 20}
                fill="transparent"
                style={{ cursor: p.current || !onOpen ? 'default' : 'pointer' }}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => !p.current && onOpen?.(p.assessmentId)}
                data-testid="trend-point"
              />
            ))}
          </svg>
          {h && hover !== null && (
            <div className="trend-tip" style={{ left: `${(x(hover) / W) * 100}%` }} data-testid="trend-tip">
              <b>{h.release} · {h.build}</b>{h.current && ' (current)'}
              <div className="muted">{new Date(h.executedAt).toLocaleString()}</div>
              <div><i className="swatch" style={{ background: AFTER }} /> After Playwright MCP <b>{fmt(h.passRateAfterMcp)}</b></div>
              <div><i className="swatch dashed" style={{ borderColor: BEFORE }} /> Automation run <b>{fmt(h.passRate)}</b></div>
              <div>{h.failed} of {h.total} failed · <span className={`pill dec-${h.decision}`}>{decisionLabel(h.decision)}</span>{h.frozen && ' 🔒 frozen'}</div>
              {!h.current && onOpen && <div className="muted">Click to open this report</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
