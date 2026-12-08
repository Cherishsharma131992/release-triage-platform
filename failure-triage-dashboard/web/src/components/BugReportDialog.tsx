import { useEffect, useState } from 'react';
import { api, type Assessment, type Attachment, type DefectCreateOptions, type FailureRecord, type JiraPriority, type NewDefectDraft, type ReportedDefect } from '../api';

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Bug report for a failure, prefilled from the triage (steps, error, Playwright MCP re-runs, environment).
 * Nothing is sent to Jira until the user reviews it and clicks Submit.
 */
export function BugReportDialog({ a, f, onClose, onReported }: {
  a: Assessment;
  f: FailureRecord;
  onClose: () => void;
  onReported: (updated: Assessment) => void;
}) {
  const [draft, setDraft] = useState<NewDefectDraft | null>(null);
  const [options, setOptions] = useState<DefectCreateOptions | null>(null);
  const [evidence, setEvidence] = useState<Attachment[]>([]);
  const [attach, setAttach] = useState(true);
  // Comma-separated text fields are kept as typed and split on submit.
  const [labels, setLabels] = useState('');
  const [components, setComponents] = useState('');
  const [versions, setVersions] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ reported: ReportedDefect; warning: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    api.bugDraft(a.id, f.id).then(
      (r) => {
        if (!alive) return;
        setDraft(r.draft);
        setOptions(r.options);
        setEvidence(r.evidence);
        setLabels(r.draft.labels.join(', '));
        setComponents(r.draft.components.join(', '));
        setVersions(r.draft.affectsVersions.join(', '));
      },
      (e) => alive && setLoadError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [a.id, f.id]);

  const set = <K extends keyof NewDefectDraft>(k: K, v: NewDefectDraft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  const submit = async () => {
    if (!draft || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const r = await api.reportBug(a.id, f.id, { ...draft, labels: list(labels), components: list(components), affectsVersions: list(versions) }, attach && evidence.length > 0);
      setDone({ reported: r.reported, warning: r.warning });
      onReported(r.assessment);
    } catch (e) {
      setSubmitError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const tooShort = !!draft && (draft.summary.trim().length < 5 || draft.description.trim().length < 10);

  return (
    <div className="modal-backdrop" onClick={submitting ? undefined : onClose}>
      <div className="modal wide bug-dialog" onClick={(e) => e.stopPropagation()} data-testid="bug-dialog" role="dialog" aria-label="Report bug in Jira">
        <div className="bug-head">
          <h3>Report bug in Jira</h3>
          <span className="mono small muted">{f.testCaseKey ?? f.testName}</span>
        </div>

        {loadError && <div className="error">{loadError}</div>}
        {!loadError && !draft && <p className="muted">Preparing the bug report…</p>}

        {done ? (
          <div className="bug-done" data-testid="bug-created">
            <p>
              Created <a href={done.reported.url} target="_blank" rel="noreferrer" className="mono">{done.reported.key}</a> ({done.reported.issueType})
              {done.reported.attachments > 0 && ` with ${done.reported.attachments} screenshot${done.reported.attachments > 1 ? 's' : ''}`}.
            </p>
            {done.warning && <div className="warn-box small">{done.warning}</div>}
            <p className="muted small">
              The failure now shows this bug. The next assessment matches the failure to {done.reported.key} through the test case label.
            </p>
            <div className="modal-actions">
              <a className="btn ghost" href={done.reported.url} target="_blank" rel="noreferrer">Open in Jira</a>
              <button className="btn" onClick={onClose}>Close</button>
            </div>
          </div>
        ) : draft && options && (
          <>
            <p className="muted small">
              Fields are filled in from the triage. Review and edit them; nothing is sent to {options.tracker} until you click Submit.
            </p>
            <div className="bug-row">
              <label>
                Project
                <select value={draft.project} onChange={(e) => set('project', e.target.value)} data-testid="bug-project">
                  {options.projects.map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
              <label>
                Issue type
                <select value={draft.issueType} onChange={(e) => set('issueType', e.target.value)} data-testid="bug-type">
                  {options.issueTypes.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              {options.fields.priority && (
                <label>
                  Priority
                  <select value={draft.priority ?? ''} onChange={(e) => set('priority', (e.target.value || null) as JiraPriority | null)} data-testid="bug-priority">
                    {options.priorities.map((p) => <option key={p}>{p}</option>)}
                  </select>
                </label>
              )}
            </div>
            <label>
              Summary
              <input value={draft.summary} maxLength={255} onChange={(e) => set('summary', e.target.value)} data-testid="bug-summary" />
            </label>
            {(options.fields.labels || options.fields.components || options.fields.affectsVersions) && (
              <div className="bug-row">
                {options.fields.labels && (
                  <label>
                    Labels (comma-separated)
                    <input value={labels} onChange={(e) => setLabels(e.target.value)} data-testid="bug-labels" />
                  </label>
                )}
                {options.fields.components && (
                  <label>
                    Components
                    <input value={components} onChange={(e) => setComponents(e.target.value)} placeholder="Must exist in Jira" />
                  </label>
                )}
                {options.fields.affectsVersions && (
                  <label>
                    Affects versions
                    <input value={versions} onChange={(e) => setVersions(e.target.value)} placeholder="Must exist in Jira" />
                  </label>
                )}
              </div>
            )}
            <label>
              Description
              <textarea className="bug-description" rows={16} value={draft.description} onChange={(e) => set('description', e.target.value)} data-testid="bug-description" />
              <span className="hint">"## " starts a heading, "- " a bullet and ``` a code block in Jira.</span>
            </label>
            {evidence.length > 0 && (
              <div className="bug-evidence">
                <label className="check">
                  <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} data-testid="bug-attach" />
                  Attach {evidence.length} screenshot{evidence.length > 1 ? 's' : ''} (original run and Playwright MCP re-runs)
                </label>
                {attach && (
                  <div className="evidence">
                    {evidence.map((e) => (
                      <a key={e.id} href={api.artifactUrl(e.id)} target="_blank" rel="noreferrer" className="thumb">
                        <img src={api.artifactUrl(e.id)} alt={e.name} />
                        <span>{e.name}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
            {submitError && <div className="error" data-testid="bug-error">{submitError}</div>}
            <div className="modal-actions">
              <button className="btn ghost" onClick={onClose} disabled={submitting}>Cancel</button>
              <button className="btn" onClick={submit} disabled={submitting || tooShort} data-testid="bug-submit">
                {submitting ? 'Submitting…' : `Submit to ${options.tracker}`}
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
