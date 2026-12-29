import type { HealthTrend, TrendPoint } from '../../../contracts/trend';

/** Same colour-blind-safe pair as the dashboard: after Playwright MCP solid blue, automation run dashed orange. */
const AFTER = '#2563eb';
const BEFORE = '#e0604b';

const W = 640;
const H = 200;
const M = { top: 18, right: 52, bottom: 34, left: 36 };
const plotW = W - M.left - M.right;
const plotH = H - M.top - M.bottom;

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (n: number) => `${n % 1 === 0 ? n : n.toFixed(1)}%`;
const day = (iso: string) => new Date(iso).toISOString().slice(0, 10);
const shortBuild = (b: string) => (b.length > 14 ? `…${b.slice(-13)}` : b);

/**
 * "Pass rate trend" block of the PDF report: a static line chart (current report and earlier reports of the same
 * environment) with the figures in a small table, since a printed chart has no hover.
 */
export function trendHtml(trend: HealthTrend | undefined): string {
  if (!trend) return '';
  const pts = trend.points;
  if (pts.length < 2) {
    return `<h3>Pass rate trend</h3><p class="muted small">No earlier report for the ${esc(trend.environment)} environment yet: the trend starts with the next report.</p>`;
  }
  const cur = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const delta = Math.round((cur.passRateAfterMcp - prev.passRateAfterMcp) * 10) / 10;
  const deltaText = delta === 0 ? 'no change' : `${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)} pts`;

  const values = pts.flatMap((p) => [p.passRate, p.passRateAfterMcp]);
  const lo = Math.max(0, Math.floor((Math.min(...values) - 2) / 5) * 5);
  const hi = 100;
  const step = hi - lo <= 25 ? 5 : hi - lo <= 50 ? 10 : 20;
  const ticks: number[] = [];
  for (let t = hi; t >= lo; t -= step) ticks.push(t);
  const x = (i: number) => M.left + (i / (pts.length - 1)) * plotW;
  const y = (v: number) => M.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const path = (get: (p: TrendPoint) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(get(p)).toFixed(1)}`).join(' ');
  const last = pts.length - 1;

  const svg = `<svg class="trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pass rate trend over ${pts.length} reports">
    ${ticks.map((t) => `<line x1="${M.left}" x2="${M.left + plotW}" y1="${y(t)}" y2="${y(t)}" stroke="#e2e8f0" stroke-width="1"/><text x="${M.left - 5}" y="${y(t) + 3}" text-anchor="end" font-size="9" fill="#64748b">${t}%</text>`).join('')}
    ${pts.map((p, i) => `<text x="${x(i)}" y="${H - M.bottom + 13}" text-anchor="middle" font-size="9" fill="${p.current ? '#0f172a' : '#64748b'}" font-weight="${p.current ? 700 : 400}">${esc(shortBuild(p.build))}<tspan x="${x(i)}" dy="11">${p.current ? 'current' : day(p.executedAt)}</tspan></text>`).join('')}
    <path d="${path((p) => p.passRate)}" fill="none" stroke="${BEFORE}" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round"/>
    <path d="${path((p) => p.passRateAfterMcp)}" fill="none" stroke="${AFTER}" stroke-width="2" stroke-linejoin="round"/>
    ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.passRate)}" r="${p.current ? 4.5 : 3.5}" fill="${BEFORE}" stroke="#fff" stroke-width="1.5"/><circle cx="${x(i)}" cy="${y(p.passRateAfterMcp)}" r="${p.current ? 5 : 3.5}" fill="${AFTER}" stroke="#fff" stroke-width="1.5"/>`).join('')}
    <text x="${x(last) + 9}" y="${y(cur.passRateAfterMcp) + 3}" font-size="10" font-weight="700" fill="#0f172a">${fmt(cur.passRateAfterMcp)}</text>
    ${Math.abs(y(cur.passRate) - y(cur.passRateAfterMcp)) > 11 ? `<text x="${x(last) + 9}" y="${y(cur.passRate) + 3}" font-size="10" font-weight="600" fill="#64748b">${fmt(cur.passRate)}</text>` : ''}
  </svg>`;

  const rows = [...pts]
    .reverse()
    .map(
      (p) => `<tr${p.current ? ' class="trend-current"' : ''}><td class="mono">${esc(p.build)}${p.current ? ' <b>(current)</b>' : ''}</td><td>${day(p.executedAt)}</td><td>${fmt(p.passRate)}</td><td><b>${fmt(p.passRateAfterMcp)}</b></td><td>${p.failed} of ${p.total}</td><td>${p.decision.replace('_', '-')}${p.frozen ? ' · frozen' : ''}</td></tr>`,
    )
    .join('');

  return `<div class="keep trend" data-testid="pdf-trend">
    <h3>Pass rate trend <span class="muted small">· ${esc(trend.environment)} · last ${pts.length} reports · ${deltaText} vs previous report</span></h3>
    <div class="trend-legend small"><span><i style="border-top:2px solid ${AFTER}"></i> After Playwright MCP re-runs</span><span><i style="border-top:2px dashed ${BEFORE}"></i> Automation run</span></div>
    ${svg}
    <table class="trend-table">
      <thead><tr><th>Build</th><th>Executed</th><th>Automation run</th><th>After Playwright MCP</th><th>Failed in run</th><th>Decision</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}
