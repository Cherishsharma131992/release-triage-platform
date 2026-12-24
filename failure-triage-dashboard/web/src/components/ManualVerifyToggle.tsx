import { useState } from 'react';
import { api, isFrozen, canManuallyVerify, isManuallyVerified, passedInPlaywrightMcp, type Assessment, type FailureRecord } from '../api';

/**
 * Switch for a new failure without Jira: "a person verified this test case manually and it works".
 * Saving re-applies the release policy (no re-run): a verified failure counts as passed in the release criteria.
 */
export function ManualVerifyToggle({ a, f, onChanged }: { a: Assessment; f: FailureRecord; onChanged: (updated: Assessment) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Already passed when Playwright MCP re-ran it: nothing to verify by hand, the policy counts it as passed.
  if (f.category === 'NEW_NO_JIRA' && passedInPlaywrightMcp(f)) {
    return (
      <div className="verify" data-testid="passed-in-mcp">
        <span className="pill ok" title="The Playwright MCP re-run passed: counted as passed by the release criteria">✔ Passed in Playwright MCP</span>
      </div>
    );
  }
  if (!canManuallyVerify(f)) return null;
  const on = isManuallyVerified(f);
  if (isFrozen(a)) {
    return on ? (
      <div className="verify" data-testid="manual-verified-final">
        <span className="pill ok" title={`Manually verified ${new Date(f.manualVerification!.verifiedAt).toLocaleString()}`}>✔ Manually verified</span>
      </div>
    ) : null;
  }

  const toggle = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      onChanged(await api.setManualVerification(a.id, f.id, !on));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="verify" onClick={(e) => e.stopPropagation()}>
      <label
        className={`switch ${on ? 'on' : ''}`}
        title={on
          ? `Manually verified ${new Date(f.manualVerification!.verifiedAt).toLocaleString()}: counted as passed by the release criteria. Click to undo.`
          : 'Mark as manually verified: a person checked this test case by hand and it works. The release criteria then count it as passed.'}
      >
        <input type="checkbox" role="switch" checked={on} disabled={saving} onChange={toggle} data-testid="manual-verify" aria-label="Manually verified" />
        <span className="track"><span className="knob" /></span>
        <span className="switch-label">{saving ? 'Saving…' : on ? 'Manually verified' : 'Not verified'}</span>
      </label>
      {error && <div className="error-text small" data-testid="manual-verify-error">{error}</div>}
    </div>
  );
}
