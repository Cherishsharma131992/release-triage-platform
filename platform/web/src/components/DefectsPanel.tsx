import { useState } from 'react';
import { api, ApiError, isFrozen, pretty, type Assessment, type DefectSummary } from '../api';
import { Collapsible } from './Collapsible';

/** Same minimum as the server (WAIVER_MIN_JUSTIFICATION). */
const MIN_JUSTIFICATION = 10;

export function DefectsPanel({ a, onWaiverAdded, open, onToggle }: { a: Assessment; onWaiverAdded: (updated?: Assessment) => void; open: boolean; onToggle: () => void }) {
  const [target, setTarget] = useState<DefectSummary | null>(null);
  const openDefects = a.defects.filter((d) => d.issue.statusCategory !== 'Done');
  const waived = openDefects.filter((d) => d.waiver).length;
  const summary = a.defects.length
    ? `${a.defects.length} Jira ${a.defects.length === 1 ? 'defect' : 'defects'} · ${openDefects.length} open · ${waived} waived`
    : 'No Jira defects';
  return (
    <Collapsible id="defects" title="Defect information" summary={summary} open={open} onToggle={onToggle}>
      {a.defects.length === 0 ? (
        <p className="muted">No Jira defects associated with this execution.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Jira</th>
              <th>Severity / priority</th>
              <th>Status</th>
              <th>Test case</th>
              <th>Impact</th>
              <th>Waiver</th>
            </tr>
          </thead>
          <tbody>
            {a.defects.map((d) => (
              <tr key={d.issue.key}>
                <td>
                  <a href={d.issue.url} target="_blank" rel="noreferrer" className="mono">{d.issue.key}</a>
                  <div className="muted small">{d.issue.summary}</div>
                </td>
                <td>{d.issue.severity} / {d.issue.priority}</td>
                <td>{d.issue.status}</td>
                <td className="mono small">{d.linkedTestCases.join(', ')}</td>
                <td><span className={`pill impact-${d.releaseImpact}`}>{pretty(d.releaseImpact)}</span></td>
                <td className="small">
                  {d.waiver ? (
                    <span title={d.waiver.justification}>✔ {d.waiver.approvedBy} ({d.waiver.approverRole}) until {d.waiver.expiresAt.slice(0, 10)}</span>
                  ) : d.waiverDeclined ? (
                    <span className="declined" title="Record waiver: No (Failures table). Click Yes there to record a waiver after all.">✗ Declined: must be fixed</span>
                  ) : d.issue.statusCategory !== 'Done' && !isFrozen(a) ? (
                    <button className="btn small" onClick={() => setTarget(d)}>Record waiver</button>
                  ) : (
                    <span className="muted">n/a</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {target && <WaiverForm a={a} d={target} onClose={() => setTarget(null)} onSaved={(updated) => { setTarget(null); onWaiverAdded(updated); }} />}
    </Collapsible>
  );
}

/** Business waiver dialog for an open Jira defect (also opened from a Failures table row). */
export function WaiverForm({ a, d, onClose, onSaved }: { a: Assessment; d: DefectSummary; onClose: () => void; onSaved: (updated?: Assessment) => void }) {
  const [approvedBy, setApprovedBy] = useState('');
  const [approverRole, setApproverRole] = useState('');
  const [justification, setJustification] = useState('');
  const [expiresAt, setExpiresAt] = useState(new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10));
  const [err, setErr] = useState<{ message: string; details: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  // Same rules as the server, shown before saving.
  const problems = [
    !approvedBy.trim() && 'Enter who approved the waiver.',
    !approverRole.trim() && 'Enter the approver role.',
    justification.trim().length < MIN_JUSTIFICATION &&
      `Justification needs at least ${MIN_JUSTIFICATION} characters (${justification.trim().length}/${MIN_JUSTIFICATION}).`,
    (!expiresAt || expiresAt < today) && 'Expiry date must be today or later.',
  ].filter((p): p is string => !!p);
  const save = async () => {
    if (problems.length || saving) return;
    setSaving(true);
    setErr(null);
    try {
      const saved = await api.addWaiver({
        jiraKey: d.issue.key, release: a.execution.release, approvedBy, approverRole, justification, expiresAt: `${expiresAt}T23:59:59Z`, assessmentId: a.id,
      });
      onSaved(saved.assessment);
    } catch (e) {
      setErr({ message: (e as Error).message, details: e instanceof ApiError ? e.details : [] });
    } finally {
      setSaving(false);
    }
  };
  const short = justification.trim().length < MIN_JUSTIFICATION;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Record business waiver for {d.issue.key}</h3>
        <p className="muted small">{d.issue.summary} · release {a.execution.release}</p>
        <label>Approved by<input value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} /></label>
        <label>Approver role<input value={approverRole} onChange={(e) => setApproverRole(e.target.value)} placeholder="e.g. VP Product" /></label>
        <label>
          Justification
          <textarea value={justification} onChange={(e) => setJustification(e.target.value)} rows={3}
            placeholder="Why the business accepts this defect for the release" data-testid="waiver-justification" />
          <span className={`hint ${short && justification ? 'warn-text' : ''}`} data-testid="waiver-justification-hint">
            {short ? `At least ${MIN_JUSTIFICATION} characters (${justification.trim().length}/${MIN_JUSTIFICATION})` : 'OK'}
          </span>
        </label>
        <label>Expires<input type="date" min={today} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></label>
        {err && (
          <div className="error" data-testid="waiver-error">
            {err.message}
            {err.details.length > 1 && <ul>{err.details.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        )}
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={save} disabled={problems.length > 0 || saving} title={problems.join(' ')} data-testid="waiver-save">
            {saving ? 'Saving…' : 'Save & re-assess'}
          </button>
        </div>
      </div>
    </div>
  );
}
