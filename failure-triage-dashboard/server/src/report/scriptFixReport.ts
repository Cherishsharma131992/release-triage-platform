import { APP_NAME, type Assessment, type FailureRecord } from '../../../contracts/domain';
import { buildScriptFixReport, type ScriptFixItem, type ScriptFixReport } from '../../../contracts/scriptFixes';
import type { Store } from '../store/store';

/** Scripts to Fix Report of an assessment: this run's failures plus the failure history of earlier runs. */
export function scriptFixReportFor(store: Store, a: Assessment, generatedAt = new Date()): ScriptFixReport {
  const past = store.historyBefore(a.execution.finishedAt, a.execution.executionId);
  // Details (name, script, stack) of tests that only failed earlier: from the latest earlier assessment that has them.
  const wanted = new Set(past.map((p) => p.testCaseKey).filter((k): k is string => !!k && !a.failures.some((f) => f.testCaseKey === k)));
  const details = new Map<string, FailureRecord>();
  if (wanted.size) {
    for (const item of store.listAssessments()) {
      if (item.executionId === a.execution.executionId) continue;
      const earlier = store.getAssessment(item.id);
      if (!earlier || earlier.execution.finishedAt > a.execution.finishedAt) continue;
      for (const f of earlier.failures) if (f.testCaseKey && wanted.has(f.testCaseKey) && !details.has(f.testCaseKey)) details.set(f.testCaseKey, f);
      if (details.size === wanted.size) break;
    }
  }
  return buildScriptFixReport(a, past, details, generatedAt);
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const when = (iso: string) => new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

function pastText(i: ScriptFixItem): string {
  if (!i.past.failedRuns) return 'First failure: not seen in earlier runs.';
  const script = i.past.scriptRuns ? `, ${i.past.scriptRuns} of them for automation reasons` : '';
  return `Failed in ${i.past.failedRuns} earlier run${i.past.failedRuns > 1 ? 's' : ''}${script} (releases ${i.past.releases.join(', ')}; last ${i.past.lastFailed}).`;
}

function itemHtml(i: ScriptFixItem): string {
  const key = i.testCaseKey ? (i.testCaseUrl ? `<a href="${esc(i.testCaseUrl)}">${esc(i.testCaseKey)}</a>` : esc(i.testCaseKey)) : '';
  return `<div class="item keep">
    <div class="ihead"><span class="pri ${i.priority}">${i.priority}</span> <b>${key}</b> ${esc(i.testName)}
      ${i.businessCritical ? '<span class="tag">Business critical</span>' : ''}${i.inThisRun ? '' : '<span class="tag past">Passed this run · from earlier runs</span>'}</div>
    <div class="where mono">${esc(i.location ?? 'Script location unknown')}${i.method ? ` · ${esc(i.method)}()` : ''}</div>
    <div class="err mono">${esc(i.error)}</div>
    <p><b>Why:</b> ${esc(i.reason)}</p>
    <p class="muted"><b>Past runs:</b> ${esc(pastText(i))}</p>
    <b>Suggested fix</b><ol>${i.fixes.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
    ${i.aiAdvice.length ? `<b>AI advice ("Validate using AI")</b><ul>${i.aiAdvice.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

/** Print-ready HTML of the Scripts to Fix Report (rendered to PDF by ./pdf). */
export function renderScriptFixHtml(r: ScriptFixReport): string {
  const summary = r.groups.map((g) => `<li><b>${g.items.length}</b> ${esc(g.label)}</li>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Scripts to Fix Report · ${esc(r.release)} · ${esc(r.build)}</title>
<style>
  @page { size: A4; margin: 16mm 12mm; }
  * { box-sizing: border-box; }
  body { font: 10.5px/1.45 "Segoe UI", system-ui, Arial, sans-serif; color: #0f172a; margin: 0; }
  h1 { font-size: 20px; margin: 2px 0 4px; } h2 { font-size: 14px; margin: 18px 0 2px; padding-bottom: 3px; border-bottom: 1.5px solid #cbd5e1; }
  p { margin: 3px 0; } ol, ul { margin: 2px 0 4px 18px; padding: 0; } a { color: #1d4ed8; text-decoration: none; }
  .muted { color: #64748b; } .mono { font-family: Consolas, "SFMono-Regular", monospace; } .small { font-size: 9.5px; }
  .head { border-bottom: 3px solid #0f172a; padding-bottom: 8px; }
  .summary { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 14px; }
  .desc { margin: 2px 0 6px; color: #475569; }
  .item { border: 1px solid #e2e8f0; border-radius: 6px; padding: 7px 10px; margin: 6px 0; }
  .keep { page-break-inside: avoid; }
  .ihead { font-size: 11.5px; }
  .where { color: #334155; margin: 2px 0; font-size: 9.5px; }
  .err { background: #f8fafc; border-left: 3px solid #b91c1c; padding: 3px 6px; margin: 3px 0; font-size: 9.5px; white-space: pre-wrap; word-break: break-word; }
  .pri { display: inline-block; padding: 1px 6px; border-radius: 9px; font-size: 9px; font-weight: 700; }
  .pri.HIGH { background: #b91c1c; color: #fff; } .pri.MEDIUM { background: #fef3c7; color: #92400e; } .pri.LOW { background: #e2e8f0; color: #334155; }
  .tag { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 9px; font-size: 9px; background: #e0f2fe; color: #075985; }
  .tag.past { background: #ede9fe; color: #5b21b6; }
</style></head>
<body>
  <div class="head">
    <div class="muted small">${esc(APP_NAME)} · SCRIPT FIX REPORT</div>
    <h1>Release ${esc(r.release)} · build ${esc(r.build)}</h1>
    <div class="muted">${r.total} script${r.total === 1 ? '' : 's'} to fix · ${r.pastRunsAnalysed} earlier run${r.pastRunsAnalysed === 1 ? '' : 's'} with failures analysed · generated ${when(r.generatedAt)}</div>
    ${r.total ? `<ul class="summary">${summary}</ul>` : ''}
  </div>
  ${r.total ? '' : '<p style="margin-top:14px">No automation script needs fixing in this run or from earlier runs.</p>'}
  ${r.groups
    .map((g) => `<h2>${esc(g.label)} (${g.items.length})</h2><p class="desc">${esc(g.description)}</p>${g.items.map(itemHtml).join('')}`)
    .join('')}
  ${r.notIncluded.length
    ? `<h2>Not included</h2><p class="desc">Failures of this run that are not script problems, or not settled yet.</p><ul>${r.notIncluded
        .map((n) => `<li>${esc(n.reason)}: <span class="mono">${esc(n.tests.join(', '))}</span></li>`)
        .join('')}</ul>`
    : ''}
</body></html>`;
}

export function scriptFixFileName(a: Assessment): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-');
  return `script-fixes-${safe(a.execution.release)}-build-${safe(a.execution.build)}.pdf`;
}
