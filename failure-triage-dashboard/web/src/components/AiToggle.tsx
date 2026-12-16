import { useState } from 'react';
import { api, type AiStatus } from '../api';

/**
 * "Enable AI" switch in the top bar: local, free, open-source AI through Ollama. When on, assessments also match Jira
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
        ? `Local AI on: ${status.chatModel} (reasoning) and ${status.embedModel} (meaning match), running in Ollama on this machine. ` +
          'Matches Jira bugs worded differently and validates unclear failures.'
        : `Turn on local AI (${status.chatModel} + ${status.embedModel} via Ollama, free and open source): matches Jira bugs worded ` +
          'differently and adds "Validate using AI" to unclear failures.';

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
