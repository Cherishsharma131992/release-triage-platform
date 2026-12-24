import { APP_NAME, bugVerifiedByPlaywrightMcp, displayCategory, isManuallyVerified, explanationParagraphs, knownOpenDefectCount, manuallyVerifiedNote, needsBugReport, type Assessment, type FailureRecord, type ReleaseHealth } from '../../../contracts/domain';
import { healthAfterRevalidation, policyPassRateNote, policyUsesAfterRerun } from '../../../contracts/health';
import { donutSegments, finalOutcome, sliceFigure } from '../../../contracts/finalOutcome';
import { mcpValidationRows } from '../../../contracts/mcpValidation';
import { errorHeadline } from '../pipeline/bugReport';
import type { HealthTrend } from '../../../contracts/trend';
import { trendHtml } from './trendHtml';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pretty = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const pct = (n: number) => `${Math.round(n * 100)}%`;
const decisionLabel = (d: string) => d.replace('_', '-');
const when = (iso: string) => new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const list = (items: string[], empty = 'None') => (items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : `<p class="muted">${empty}</p>`);
const link = (url: string | null | undefined, text: string) => (url ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text));
const usesAI = (provider: string) => provider !== 'builtin';

function healthRow(label: string, h: ReleaseHealth): string {
  return `<tr><th>${esc(label)}</th><td>${h.total}</td><td class="good">${h.passed}</td><td class="bad">${h.failed}</td><td class="warn">${h.broken}</td><td>${h.skipped}</td><td><b>${h.passRate}%</b></td></tr>`;
}

/** Final outcome of every test case as a donut with a counted legend (top right of the report). */
function outcomePie(a: Assessment): string {
  const outcome = finalOutcome(a);
  const r = 15.9155; // circumference = 100, so dash lengths are percentages
  const segs = donutSegments(outcome)
    .map(
      (s) =>
        `<circle cx="21" cy="21" r="${r}" fill="none" stroke="${s.slice.color}" stroke-width="6" pathLength="100" stroke-dasharray="${s.dashArray}" stroke-dashoffset="${s.dashOffset}" transform="rotate(-90 21 21)"><title>${esc(s.slice.label)}: ${sliceFigure(s.slice.count, outcome.total)}</title></circle>`,
    )
    .join('');
  const legend = outcome.slices
    .map(
      (s) =>
        `<li><span class="sw" style="background:${s.color}"></span><span>${esc(s.label)}${s.ids.length ? `<div class="muted ids">${esc(s.ids.join(', '))}</div>` : ''}</span><b>${sliceFigure(s.count, outcome.total)}</b></li>`,
    )
    .join('');
  return `<div class="pie" data-testid="final-outcome-pie">
      <svg viewBox="0 0 42 42" width="92" height="92"><circle cx="21" cy="21" r="${r}" fill="none" stroke="#e7e7e7" stroke-width="6"/>${segs}<text x="21" y="22.5" text-anchor="middle" font-size="9" font-weight="700" fill="#0f172a">${outcome.total}</text><text x="21" y="27.5" text-anchor="middle" font-size="3.6" fill="#64748b">test cases</text></svg>
      <div><h3>Final outcome</h3><ul class="legend">${legend}</ul></div>
    </div>`;
}

function jiraCell(f: FailureRecord): string {
  const how = f.reportedDefect ? `<div class="muted">${f.reportedDefect.action === 'REOPENED' ? 'Reopened' : 'Reported'} from dashboard</div>` : '';
  if (f.jira) return `${link(f.jira.issue.url, f.jira.issue.key)}<div class="muted">${esc(f.jira.issue.severity)} · ${esc(f.jira.issue.status)}</div>${how}`;
  if (f.reportedDefect) return `${link(f.reportedDefect.url, f.reportedDefect.key)}${how}`;
  if (f.closedDefect && needsBugReport(f)) {
    const c = f.closedDefect.issue;
    return `<span class="muted">Matches closed</span> ${link(c.url, c.key)} <span class="muted">(${esc(c.status)})</span><div class="muted">Reopen it or report a new bug</div>`;
  }
  return '<span class="muted">—</span>';
}

/** Standalone, print-ready HTML of an assessment (the content of the dashboard), rendered to PDF by ./pdf. */
/** `trend`: pass rates of this and earlier reports of the same environment (shown under Release health). */
export function renderReportHtml(a: Assessment, generatedAt = new Date(), trend?: HealthTrend): string {
  const d = a.decision;
  const verifiedNote = manuallyVerifiedNote(a.failures);
  const e = a.execution;
  const after = healthAfterRevalidation(a);
  const failedCriteria = d.criteria.filter((c) => !c.passed);
  // Playwright MCP validation table: Total failures, its sub-categories and the sub-categories of executed scenarios.
  // Rows with a count of 0 are left out (as on the dashboard).
  const mcpRows = mcpValidationRows(a.failures);
  const ids = (fs: FailureRecord[]) => (fs.length ? fs.map((f) => esc(f.testCaseKey ?? f.testName)).join(', ') : '<span class="muted">None</span>');
  const c = a.categoryCounts;
  const impactRank = { BLOCKING: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  const failures = [...a.failures].sort((x, y) => impactRank[x.releaseImpact] - impactRank[y.releaseImpact]);
  const model = a.audit.model;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Release ${esc(e.release)} · ${esc(e.build)} · ${decisionLabel(d.decision)}</title>
<style>
  @page { size: A4; margin: 16mm 12mm 16mm 12mm; }
  * { box-sizing: border-box; }
  body { font: 10.5px/1.45 "Segoe UI", system-ui, -apple-system, Arial, sans-serif; color: #0f172a; margin: 0; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 14px; margin: 18px 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid #cbd5e1; }
  h3 { font-size: 11px; margin: 8px 0 4px; text-transform: uppercase; color: #334155; letter-spacing: .02em; }
  p { margin: 4px 0; } ul { margin: 2px 0 2px 16px; padding: 0; } a { color: #1d4ed8; text-decoration: none; }
  .muted { color: #64748b; } .mono { font-family: Consolas, "SFMono-Regular", monospace; } .small { font-size: 9.5px; }
  .good { color: #15803d; } .bad { color: #b91c1c; } .warn { color: #b45309; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 3px solid #0f172a; padding-bottom: 10px; }
  .badge { font-size: 22px; font-weight: 800; padding: 8px 18px; border-radius: 8px; color: #fff; white-space: nowrap; }
  .badge.GO { background: #15803d; } .badge.NO_GO { background: #b91c1c; } .badge.HOLD { background: #b45309; }
  .meta { display: grid; grid-template-columns: auto 1fr auto 1fr; gap: 2px 10px; margin-top: 8px; }
  .meta b { color: #475569; font-weight: 600; }
  .meta .frozen { color: #166534; font-weight: 600; }
  .cols { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
  .box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 9px; }
  table { width: 100%; border-collapse: collapse; margin: 4px 0; page-break-inside: auto; }
  tr { page-break-inside: avoid; } thead { display: table-header-group; }
  th, td { text-align: left; vertical-align: top; padding: 4px 6px; border-bottom: 1px solid #e2e8f0; }
  thead th { background: #f1f5f9; font-size: 9.5px; text-transform: uppercase; color: #475569; }
  .kv th { width: 52%; font-weight: 500; color: #334155; }
  .kv tr.lvl-0 th { font-weight: 600; color: #0f172a; }
  .kv tr.lvl-1 th { padding-left: 14px; }
  .kv tr.lvl-2 th { padding-left: 30px; }
  .pill { display: inline-block; padding: 1px 6px; border-radius: 9px; font-size: 9px; font-weight: 600; background: #e2e8f0; white-space: nowrap; }
  .pill.pass { background: #dcfce7; color: #166534; } .pill.fail { background: #fee2e2; color: #991b1b; }
  .impact-BLOCKING { background: #b91c1c; color: #fff; } .impact-HIGH { background: #fee2e2; color: #991b1b; }
  .impact-MEDIUM { background: #fef3c7; color: #92400e; } .impact-LOW { background: #e2e8f0; color: #334155; }
  .int-OK { background: #dcfce7; color: #166534; } .int-DEGRADED { background: #fef3c7; color: #92400e; } .int-UNAVAILABLE { background: #fee2e2; color: #991b1b; }
  .detail td { border-bottom: 1px solid #cbd5e1; padding-top: 0; color: #334155; }
  .risk { font-size: 13px; font-weight: 700; }
  .keep { page-break-inside: avoid; }
  .head > div:nth-child(2) { flex: 0 0 auto; }
  .head .badge { display: inline-block; }
  .pie { display: flex; gap: 8px; align-items: center; width: 265px; margin: 6px 0 0 auto; text-align: left; }
  .pie svg { flex: 0 0 auto; }
  .pie h3 { margin: 0 0 3px; }
  .legend { list-style: none; margin: 0; padding: 0; font-size: 9.5px; }
  .legend li { display: grid; grid-template-columns: 8px 1fr auto; gap: 5px; align-items: start; margin-bottom: 1px; }
  .legend .sw { width: 8px; height: 8px; border-radius: 2px; margin-top: 3px; }
  .legend .ids { font-size: 8.5px; }
  .legend b { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  .trend h3 { margin: 10px 0 4px; font-size: 12px; }
  .trend-legend { display: flex; gap: 16px; margin-bottom: 2px; }
  .trend-legend i { display: inline-block; width: 16px; vertical-align: middle; margin-right: 4px; }
  .trend-svg { width: 100%; max-width: 640px; height: auto; display: block; }
  .trend-table td, .trend-table th { padding: 2px 6px; }
  .trend-current td { background: #eff6ff; }
  .audit { margin-top: 16px; padding-top: 6px; border-top: 1px solid #cbd5e1; color: #64748b; font-size: 9px; }
</style></head>
<body>
  <div class="head">
    <div>
      <div class="muted small">${esc(APP_NAME)} · RELEASE QUALITY REPORT</div>
      <h1>Release ${esc(e.release)} · build ${esc(e.build)}</h1>
      <div class="meta">
        <b>Environment</b><span>${esc(e.environment)}</span>
        <b>Executed</b><span>${when(e.finishedAt)}</span>
        <b>Triggered by</b><span>${esc(e.triggeredBy)}</span>
        <b>CI run</b><span>${e.ciJobUrl ? link(e.ciJobUrl, e.ciJobUrl) : '—'}</span>
        <b>Execution</b><span class="mono">${esc(e.executionId)}</span>
        <b>Generated</b><span>${when(generatedAt.toISOString())}</span>
        ${a.frozen ? `<b>Status</b><span class="frozen">&#128274; Final: frozen ${when(a.frozen.frozenAt)}</span>` : ''}
      </div>
    </div>
    <div style="text-align:right">
      <div class="badge ${d.decision}">${decisionLabel(d.decision)}</div>
      <p class="risk">Risk ${d.riskScore}/100 · ${esc(d.riskLevel)}</p>
      <p class="muted small">${d.criteria.length - failedCriteria.length}/${d.criteria.length} release criteria passed</p>
      ${outcomePie(a)}
    </div>
  </div>

  <h2>Release decision</h2>
  <div class="cols">
    <div class="box"><h3>Key release blockers</h3>${list(d.blockers)}</div>
    <div class="box"><h3>Outstanding validation / approvals</h3>${list(d.outstandingValidations)}</div>
    <div class="box"><h3>Accepted risks (waivers)</h3>${list(d.acceptedRisks)}</div>
  </div>
  <h3>Decision explanation</h3>
  ${list([...explanationParagraphs(d.explanation), verifiedNote].filter((x): x is string => !!x))}
  ${d.businessCriticalImpacted.length ? `<p><b>Business-critical tests impacted:</b> ${esc(d.businessCriticalImpacted.join(', '))}</p>` : ''}

  <h2>Release health</h2>
  <table>
    <thead><tr><th></th><th>Total</th><th>Passed</th><th>Failed</th><th>Broken</th><th>Skipped</th><th>Pass rate</th></tr></thead>
    <tbody>
      ${healthRow(`Automation run (before Playwright MCP)${policyUsesAfterRerun(a) ? '' : ' · used by release policy'}`, a.health)}
      ${healthRow(`After Playwright MCP re-runs${policyUsesAfterRerun(a) ? ' · used by release policy' : ''}`, after.health)}
    </tbody>
  </table>
  <p class="muted small">${
    after.rerun === 0
      ? 'No failures were re-run through Playwright MCP, so health is unchanged.'
      : `${after.rerun} failure(s) re-run through Playwright MCP: ${after.recovered} passed on re-run (counted as passed), ${after.rerun - after.recovered} still failing.`
  } ${esc(policyPassRateNote(a))}</p>
  ${trendHtml(trend)}

  <div class="cols keep" style="grid-template-columns: 1.3fr 1fr">
    <div>
      <h2>Playwright MCP validation</h2>
      ${mcpRows.length
        ? `<table class="kv"><tbody>
        ${mcpRows.map((r) => `<tr class="lvl-${r.level}"><th>${r.level ? '↳ ' : ''}${esc(r.label)}${r.note ? ` <span class="small muted">${esc(r.note)}</span>` : ''}</th><td><b>${r.items.length}</b>${r.key === 'TOTAL' ? '' : ` <span class="small">${ids(r.items)}</span>`}</td></tr>`).join('\n        ')}
      </tbody></table>`
        : '<p class="muted small">No failures in this run: nothing for Playwright MCP to validate.</p>'}
    </div>
    <div>
      <h2>Failure classification</h2>
      <table class="kv"><tbody>
        <tr><th>Known open Jira defects</th><td>${knownOpenDefectCount(c)}</td></tr>
        <tr><th>New, no Jira</th><td>${c.newWithoutJira}</td></tr>
        <tr><th>Potential genuine defects</th><td><b>${c.potentialGenuineDefects}</b></td></tr>
        <tr><th>Automation / flaky</th><td>${c.automationOrFlaky}</td></tr>
        <tr><th>Environment · Test data · Inconclusive</th><td>${c.environment} · ${c.testData} · ${c.inconclusive}</td></tr>
      </tbody></table>
    </div>
  </div>

  <h2>Mandatory release criteria</h2>
  <table>
    <thead><tr><th style="width:9%">Rule</th><th>Criterion</th><th style="width:16%">Result</th></tr></thead>
    <tbody>${d.criteria
      .map(
        (cr) => `<tr><td class="mono">${esc(cr.ruleId)}</td><td>${esc(cr.name)}<div class="muted small">${esc(cr.details)}</div>${
          !cr.passed && cr.evidence.length ? `<ul class="small">${cr.evidence.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''
        }</td><td>${cr.passed ? '<span class="pill pass">PASS</span>' : `<span class="pill fail">FAIL → ${decisionLabel(cr.outcomeIfFailed)}</span>`}</td></tr>`,
      )
      .join('')}</tbody>
  </table>

  <h2>Failures (${a.failures.length})</h2>
  ${
    failures.length
      ? `<table>
    <thead><tr><th style="width:27%">Test case</th><th>Category</th><th>${usesAI(model.provider) ? 'AI classification' : 'Classification'}</th><th>Jira</th><th>Re-validation</th><th>Impact</th></tr></thead>
    <tbody>${failures
      .map(
        (f) => `<tr>
        <td><span class="mono">${esc(f.testCaseKey ?? '')}</span><div>${esc(f.testName)}${f.businessCritical ? ' <span class="pill impact-HIGH">business-critical</span>' : ''}</div><div class="muted small">${esc(f.component)} · ${pretty(f.recurrence)}</div></td>
        <td>${pretty(displayCategory(f.category))}</td>
        <td>${pretty(f.finalAnalysis.classification)}<div class="muted small">confidence ${pct(f.finalAnalysis.confidence)}</div></td>
        <td class="small">${jiraCell(f)}</td>
        <td>${pretty(f.validation.status)}${isManuallyVerified(f) ? '<div><span class="pill pass">✔ Manually verified</span></div>' : ''}</td>
        <td><span class="pill impact-${f.releaseImpact}">${pretty(f.releaseImpact)}</span></td>
      </tr>
      <tr class="detail"><td colspan="6" class="small"><b>Root cause:</b> ${esc(f.finalAnalysis.rootCause)} <b>Next action:</b> ${esc(f.finalAnalysis.recommendedAction)}${
        f.errorMessage ? `<div class="mono muted">${esc(errorHeadline(f.errorMessage).slice(0, 220))}</div>` : ''
      }</td></tr>`,
      )
      .join('')}</tbody>
  </table>`
      : '<p class="muted">No failures in this execution.</p>'
  }

  <h2>Defect information</h2>
  ${
    a.defects.length
      ? `<table>
    <thead><tr><th>Jira</th><th>Severity / priority</th><th>Status</th><th>Test case</th><th>Impact</th><th>Waiver</th></tr></thead>
    <tbody>${a.defects
      .map(
        (df) => `<tr><td>${link(df.issue.url, df.issue.key)}<div class="muted small">${esc(df.issue.summary)}</div></td><td>${esc(df.issue.severity)} / ${esc(df.issue.priority)}</td><td>${esc(df.issue.status)}</td><td class="mono small" style="white-space:nowrap">${esc(df.linkedTestCases.join(', '))}</td><td><span class="pill impact-${df.releaseImpact}">${pretty(df.releaseImpact)}</span></td><td class="small">${
          df.waiver
            ? `${esc(df.waiver.approvedBy)} (${esc(df.waiver.approverRole)}) until ${esc(df.waiver.expiresAt.slice(0, 10))}`
            : df.waiverDeclined
              ? '<b>Declined</b>: must be fixed before release'
              : '<span class="muted">—</span>'
        }</td></tr>`,
      )
      .join('')}</tbody>
  </table>`
      : '<p class="muted">No Jira defects associated with this execution.</p>'
  }

  <div class="keep"><h2>Integrations</h2>
  <p>${a.integrations.map((i) => `<span class="pill int-${i.status}">${esc(i.name)}: ${esc(i.status)}</span>${i.message ? ` <span class="muted small">${esc(i.message)}</span>` : ''}`).join(' &nbsp; ')}</p></div>

  <div class="audit">
    Assessment <span class="mono">${esc(a.id)}</span> · ${usesAI(model.provider) ? 'AI model' : 'Triage engine'} ${esc(model.provider)}/${esc(model.model)} v${esc(model.version)} ·
    Policy ${esc(a.audit.policy.name)} v${esc(a.audit.policy.version)} (hash <span class="mono">${esc(a.audit.policy.hash)}</span>) ·
    Analysed ${when(a.audit.analysisCompletedAt)} in ${a.audit.durationMs} ms · Platform v${esc(a.audit.platformVersion)}
  </div>
</body></html>`;
}

/** Download file name, e.g. release-2.14.0-build-2.14.0-rc.3-NO-GO.pdf */
export function reportFileName(a: Assessment): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-');
  return `release-${safe(a.execution.release)}-build-${safe(a.execution.build)}-${decisionLabel(a.decision.decision)}.pdf`;
}
