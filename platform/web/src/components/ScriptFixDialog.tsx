import { useEffect, useState } from 'react';
import { api, isFrozen, type Assessment, type ScriptFixItem, type ScriptFixReport } from '../api';
import { JiraIssueDialog, type IssueSource } from './BugReportDialog';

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

/**
 * "Scripts to Fix Report": automation scripts to fix, by kind of fix, from this run and earlier runs; downloadable
 * as PDF, and can be raised as one Jira ticket.
 */
export function ScriptFixDialog({ a, onClose, onChanged }: { a: Assessment; onClose: () => void; onChanged: (updated: Assessment) => void }) {
  const [report, setReport] = useState<ScriptFixReport | null>(null);
  const [ticketForm, setTicketForm] = useState(false);
  const ticket = a.scriptFixTicket ?? null;
  const ticketSource: IssueSource = {
    id: `script-fixes/${a.id}`,
    title: 'Create Jira ticket for script fixes',
    subject: `Release ${a.execution.release} · build ${a.execution.build}`,
    preparing: 'Preparing the ticket…',
    load: () => api.scriptFixTicketDraft(a.id),
    send: (draft) => api.createScriptFixTicket(a.id, draft),
    doneNote: (r) => `${r.key} lists every script in this report with its suggested fix. The report shows the ticket from now on.`,
  };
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
      <div className="modal wide bug-dialog script-fix" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Scripts to Fix Report" data-testid="script-fix-dialog">
        <div className="bug-head">
          <h3>Scripts to Fix Report</h3>
          <span className="small muted">Release {a.execution.release} · build {a.execution.build}</span>
        </div>
        {ticket && (
          <p className="small fix-ticket" data-testid="script-fix-ticket">
            Jira ticket{' '}
            <a className="mono" href={ticket.url} target="_blank" rel="noreferrer">{ticket.key}</a>{' '}
            created for these fixes on {new Date(ticket.reportedAt).toLocaleString()}.
          </p>
        )}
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
          {ticket ? (
            <a className="btn ghost" href={ticket.url} target="_blank" rel="noreferrer">Open {ticket.key} in Jira</a>
          ) : isFrozen(a) ? null : (
            <button
              className="btn ghost"
              onClick={() => setTicketForm(true)}
              disabled={!report || report.total === 0}
              title={report && report.total === 0 ? 'No scripts to fix' : 'Create one Jira ticket listing these scripts and their suggested fixes'}
              data-testid="script-fix-create-ticket"
            >
              Create Jira ticket
            </button>
          )}
          <button className="btn ghost" onClick={download} disabled={!report || downloading} data-testid="script-fix-pdf">
            {downloading ? 'Preparing PDF…' : 'Download PDF'}
          </button>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
      {ticketForm && (
        <div onClick={(e) => e.stopPropagation()}>
          <JiraIssueDialog source={ticketSource} onClose={() => setTicketForm(false)} onReported={onChanged} />
        </div>
      )}
    </div>
  );
}
