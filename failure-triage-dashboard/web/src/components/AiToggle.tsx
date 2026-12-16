import { useState } from 'react';
import { api, type AiStatus } from '../api';

/**
 * "Enable AI" switch in the top bar: AI through OpenRouter (free NVIDIA Nemotron by default). When on, assessments also match Jira
 * bugs by meaning, and failures the re-run could not settle get "Validate using AI".
 */
export function AiToggle({ status, onChange }: { status: AiStatus; onChange: (s: AiStatus) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = status.enabled;
  const notReady = on && !status.ready;

  const toggle = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      onChange(await api.setAiEnabled(!on));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const title = error
    ? error
    : notReady
      ? `AI is on but not ready: ${status.message}`
      : on
        ? `AI on: ${status.model} via ${status.provider}. Matches Jira bugs worded differently and validates unclear failures. ` +
          `Failure and Jira text is sent to ${status.provider}.`
        : `Turn on AI (${status.model} via ${status.provider}): matches Jira bugs worded differently and adds ` +
          `"Validate using AI" to unclear failures. Failure and Jira text is sent to ${status.provider}.`;

  return (
    <label className={`switch ai-toggle ${on ? 'on' : ''} ${notReady ? 'warn' : ''}`} title={title} data-testid="ai-toggle">
      <input type="checkbox" role="switch" checked={on} disabled={saving} onChange={toggle} aria-label="Enable AI" />
      <span className="track"><span className="knob" /></span>
      <span className="switch-label">
        {saving ? 'Saving…' : 'Enable AI'}
        {notReady && <span className="ai-warn" aria-label="AI not ready"> !</span>}
      </span>
    </label>
  );
}
