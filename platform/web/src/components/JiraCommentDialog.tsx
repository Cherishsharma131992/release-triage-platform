import { useEffect, useState } from 'react';
import { api, type Assessment, type CommentTemplate, type DefectComment, type FailureRecord } from '../api';

const MIN = 5;

/**
 * Adds a comment to the Jira defect of a known open defect: pick a predefined comment
 * ("re-occurred in release …") or write your own. Nothing is sent until "Add comment".
 */
export function JiraCommentDialog({ a, f, onClose, onAdded }: {
  a: Assessment;
  f: FailureRecord;
  onClose: () => void;
  onAdded: (updated: Assessment) => void;
}) {
  const [templates, setTemplates] = useState<CommentTemplate[]>([]);
  const [previous, setPrevious] = useState<DefectComment[]>([]);
  const [choice, setChoice] = useState('');
  const [text, setText] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<DefectComment | null>(null);
  const key = f.jira?.issue.key ?? '';

  useEffect(() => {
    let alive = true;
    api.jiraCommentOptions(a.id, f.id).then(
      (r) => {
        if (!alive) return;
        setTemplates(r.templates);
        setPrevious(r.comments);
        setChoice(r.templates[0]?.id ?? 'custom');
        setText(r.templates[0]?.text ?? '');
      },
      (e) => alive && setLoadError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [a.id, f.id]);

  const pick = (id: string) => {
    setChoice(id);
    setText(templates.find((t) => t.id === id)?.text ?? '');
  };

  const send = async () => {
    if (sending || text.trim().length < MIN) return;
    setSending(true);
    setError(null);
    try {
      const r = await api.addJiraComment(a.id, f.id, text);
      setDone(r.comment);
      onAdded(r.assessment);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={sending ? undefined : onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} data-testid="comment-dialog" role="dialog" aria-label="Add comment in Jira">
        <div className="bug-head">
          <h3>Add comment to {key}</h3>
          <span className="mono small muted">{f.testCaseKey ?? f.testName}</span>
        </div>
        {f.jira && <p className="muted small">{f.jira.issue.summary} · {f.jira.issue.status}</p>}
        {loadError && <div className="error">{loadError}</div>}

        {done ? (
          <>
            <p>Comment added to <a href={done.url} target="_blank" rel="noreferrer" className="mono">{done.issueKey}</a>.</p>
            <div className="modal-actions">
              <a className="btn ghost" href={done.url} target="_blank" rel="noreferrer">Open in Jira</a>
              <button className="btn" onClick={onClose}>Close</button>
            </div>
          </>
        ) : templates.length > 0 && (
          <>
            <div className="comment-choices" role="radiogroup" aria-label="Comment">
              {templates.map((t) => (
                <label key={t.id} className="check">
                  <input type="radio" name="comment-template" checked={choice === t.id} onChange={() => pick(t.id)} data-testid={`comment-template-${t.id}`} />
                  {t.label}
                </label>
              ))}
            </div>
            <label>
              Comment (edit as needed)
              <textarea rows={7} value={text} onChange={(e) => { setText(e.target.value); }} data-testid="comment-text"
                placeholder="Write your comment for the Jira defect" />
              <span className="hint">"- " starts a bullet and ``` a code block in Jira.</span>
            </label>
            {previous.length > 0 && (
              <div className="small muted" data-testid="comment-previous">
                Added from the dashboard before: {previous.map((c) => new Date(c.addedAt).toLocaleString()).join(', ')}
              </div>
            )}
            {error && <div className="error" data-testid="comment-error">{error}</div>}
            <div className="modal-actions">
              <button className="btn ghost" onClick={onClose} disabled={sending}>Cancel</button>
              <button className="btn" onClick={send} disabled={sending || text.trim().length < MIN} data-testid="comment-submit"
                title={text.trim().length < MIN ? `At least ${MIN} characters` : undefined}>
                {sending ? 'Adding…' : 'Add comment in Jira'}
              </button>
            </div>
          </>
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
