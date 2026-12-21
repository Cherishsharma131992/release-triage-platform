import { useEffect, useState } from 'react';
import { api, type Assessment, type ScriptFixItem, type ScriptFixReport } from '../api';

function pastText(i: ScriptFixItem): string {
  if (!i.past.failedRuns) return 'Not seen in earlier runs';
  const script = i.past.scriptRuns ? `, ${i.past.scriptRuns} for automation reasons` : '';
  return `Failed in ${i.past.failedRuns} earlier run${i.past.failedRuns > 1 ? 's' : ''}${script} (${i.past.releases.join(', ')}; last ${i.past.lastFailed})`;
}

function Item({ i }: { i: ScriptFixItem }) {
  return (
    <li className="fix-item" data-testid="script-fix-item" data-key={i.testCaseKey ?? ''}>
      <div className="fix-head">
        <span className={`fix-pri ${i.priority}`}>{i.priority}</span>
        {i.testCaseUrl ? <a className="mono" href={i.testCaseUrl} target="_blank" rel="noreferrer">{i.testCaseKey}</a> : <span className="mono">{i.testCaseKey}</span>}
        <span className="fix-name">{i.testName}</span>
        {i.businessCritical && <span className="fix-tag">Business critical</span>}
        {!i.inThisRun && <span className="fix-tag past">Passed this run · from earlier runs</span>}
      </div>
      <div className="mono small muted">{i.location ?? 'Script location unknown'}{i.method ? ` · ${i.method}()` : ''}</div>
      <div className="fix-err mono">{i.error}</div>
      <p className="small"><b>Why:</b> {i.reason}</p>
      <p className="small muted"><b>Past runs:</b> {pastText(i)}</p>
      <b className="small">Suggested fix</b>
      <ol className="small">{i.fixes.map((x, n) => <li key={n}>{x}</li>)}</ol>
      {i.aiAdvice.length > 0 && (
        <>
          <b className="small">AI advice</b>
          <ul className="small">{i.aiAdvice.map((x, n) => <li key={n}>{x}</li>)}</ul>
        </>
      )}
    </li>
  );
}

/** "Script fix report": automation scripts to fix, by kind of fix, from this run and earlier runs; downloadable as PDF. */
export function ScriptFixDialog({ a, onClose }: { a: Assessment; onClose: () => void }) {
  const [report, setReport] = useState<ScriptFixReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let live = true;
    api.scriptFixes(a.id).then((r) => live && setReport(r), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [a]);

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      await api.downloadReport(a.id, 'script-fixes.pdf');
    } catch (e) {
      setError(`PDF download failed: ${(e as Error).message}`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide bug-dialog script-fix" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Script fix report" data-testid="script-fix-dialog">
        <div className="bug-head">
          <h3>Script fix report</h3>
          <span className="small muted">Release {a.execution.release} · build {a.execution.build}</span>
        </div>
        {!report && !error && <div className="ai-running"><span className="spinner" /> Building the report…</div>}
        {error && <div className="error">{error}</div>}
        {report && (
          <>
            <p className="small muted">
              {report.total} script{report.total === 1 ? '' : 's'} to fix, from this run and {report.pastRunsAnalysed} earlier run
              {report.pastRunsAnalysed === 1 ? '' : 's'} with failures. Rule-based: from the error, stack trace, re-run result, manual checks and failure history.
            </p>
            {report.total > 0 && (
              <div className="fix-summary" data-testid="script-fix-summary">
                {report.groups.map((g) => (
                  <a key={g.category} className="chip" href={`#fix-${g.category}`}
                    onClick={(e) => { e.preventDefault(); document.getElementById(`fix-${g.category}`)?.scrollIntoView({ behavior: 'smooth' }); }}>
                    {g.label} <b>{g.items.length}</b>
                  </a>
                ))}
              </div>
            )}
            {report.total === 0 && <p>No automation script needs fixing in this run or from earlier runs.</p>}
            {report.groups.map((g) => (
              <section key={g.category} id={`fix-${g.category}`} className="fix-group" data-testid={`script-fix-group-${g.category}`}>
                <h4>{g.label} ({g.items.length})</h4>
                <p className="small muted">{g.description}</p>
                <ul className="fix-list">{g.items.map((i) => <Item key={`${i.testCaseKey}-${i.inThisRun}`} i={i} />)}</ul>
              </section>
            ))}
            {report.notIncluded.length > 0 && (
              <section className="fix-group">
                <h4>Not included</h4>
                <ul className="small">
                  {report.notIncluded.map((n) => <li key={n.reason}>{n.reason}: <span className="mono">{n.tests.join(', ')}</span></li>)}
                </ul>
              </section>
            )}
          </>
        )}
        <div className="modal-actions">
          <button className="btn ghost" onClick={download} disabled={!report || downloading} data-testid="script-fix-pdf">
            {downloading ? 'Preparing PDF…' : 'Download PDF'}
          </button>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
