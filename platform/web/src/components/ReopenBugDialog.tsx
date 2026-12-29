import { useEffect, useState } from 'react';
import { api, type Assessment, type FailureRecord, type JiraIssue, type JiraMatch } from '../api';

/**
 * Reopens the closed (Done) Jira bug a reproduced failure matches, with an editable comment on why it is back.
 * Nothing is sent until "Reopen in Jira".
 */
export function ReopenBugDialog({ a, f, onClose, onReopened, onReportNew }: {
  a: Assessment;
  f: FailureRecord;
  onClose: () => void;
  onReopened: (updated: Assessment) => void;
  /** Switch to "Report new bug in Jira" instead. */
  onReportNew: () => void;
}) {
  const [match, setMatch] = useState<JiraMatch | null>(f.closedDefect ?? null);
  const [comment, setComment] = useState('');
  const [canComment, setCanComment] = useState(true);
  const [supported, setSupported] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ issue: JiraIssue; warning: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    api.reopenOptions(a.id, f.id).then(
      (r) => {
        if (!alive) return;
        setMatch(r.match);
        setComment(r.comment);
        setCanComment(r.canComment);
        setSupported(r.supported);
      },
      (e) => alive && setLoadError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [a.id, f.id]);

  const issue = match?.issue;
  const reopen = async () => {
    if (sending || !issue) return;
    setSending(true);
    setError(null);
    try {
      const r = await api.reopenBug(a.id, f.id, canComment ? comment : '');
      setDone({ issue: r.issue, warning: r.warning });
      onReopened(r.assessment);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={sending ? undefined : onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} data-testid="reopen-dialog" role="dialog" aria-label="Reopen existing bug in Jira">
        <div className="bug-head">
          <h3>Reopen existing bug {issue?.key}</h3>
          <span className="mono small muted">{f.testCaseKey ?? f.testName}</span>
        </div>
        {loadError && <div className="error">{loadError}</div>}

        {done ? (
          <>
            <p data-testid="reopen-done">
              <a href={done.issue.url} target="_blank" rel="noreferrer" className="mono">{done.issue.key}</a> is reopened (status {done.issue.status}).
              The failure is now tracked by it as a known open defect.
            </p>
            {done.warning && <div className="error">{done.warning}</div>}
            <div className="modal-actions">
              <a className="btn ghost" href={done.issue.url} target="_blank" rel="noreferrer">Open in Jira</a>
              <button className="btn" onClick={onClose}>Close</button>
            </div>
          </>
        ) : (
          issue && (
            <>
              <div className="reopen-issue">
                <div>
                  <a href={issue.url} target="_blank" rel="noreferrer" className="mono jira-link">{issue.key}</a>{' '}
                  <span className="pill">{issue.status}</span> <span className="muted small">{issue.severity} · {issue.priority}</span>
                </div>
                <div>{issue.summary}</div>
                {issue.resolutionDate && <div className="muted small">Closed {new Date(issue.resolutionDate).toLocaleDateString()}{issue.fixVersions.length ? ` · fixed in ${issue.fixVersions.join(', ')}` : ''}</div>}
                <ul className="small muted reopen-why">
                  {match!.reasons.map((r) => <li key={r}>{r}</li>)}
                </ul>
              </div>
              {canComment && (
                <label>
                  Comment added to {issue.key} (edit as needed)
                  <textarea rows={5} value={comment} onChange={(e) => setComment(e.target.value)} data-testid="reopen-comment" />
                </label>
              )}
              {!supported && <div className="error">The defect tracker does not support reopening issues; report a new bug instead.</div>}
              {error && <div className="error" data-testid="reopen-error">{error}</div>}
              <div className="modal-actions">
                <button className="btn ghost" onClick={onClose} disabled={sending}>Cancel</button>
                <button className="btn ghost" onClick={onReportNew} disabled={sending} data-testid="reopen-report-new">Report new bug instead</button>
                <button className="btn" onClick={reopen} disabled={sending || !supported} data-testid="reopen-submit">
                  {sending ? 'Reopening…' : `Reopen ${issue.key} in Jira`}
                </button>
              </div>
            </>
          )
        )}
        {loadError && (
          <div className="modal-actions">
            <button className="btn" onClick={onClose}>Close</button>
          </div>
        )}
      </div>
    </div>
  );
}
