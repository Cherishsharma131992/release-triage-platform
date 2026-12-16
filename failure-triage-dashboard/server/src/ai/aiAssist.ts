import type { AiStatus } from '../../../contracts/domain';
import type { Store } from '../store/store';
import { AiBugMatcher } from './aiBugMatcher';
import { AiClient, aiConfigFromEnv, type AiClientConfig } from './aiClient';

const SETTING = 'ai.enabled';

/**
 * The "Enable AI" switch and the AI behind it (OpenRouter's free NVIDIA Nemotron by default). Off by default
 * (AI_ENABLED=true turns it on until the switch is used); the choice is saved in the database. When on and the API key
 * works, assessments also match Jira bugs by meaning, and failures can be reviewed with "Validate using AI".
 */
export class AiAssist {
  readonly ai: AiClient;
  readonly matcher: AiBugMatcher;

  constructor(
    private readonly store: Store,
    cfg: AiClientConfig = aiConfigFromEnv(process.env),
    private readonly defaultEnabled = /^(1|true|yes)$/i.test(process.env.AI_ENABLED ?? ''),
  ) {
    this.ai = new AiClient(cfg);
    this.matcher = new AiBugMatcher(this.ai);
  }

  enabled(): boolean {
    const saved = this.store.getSetting(SETTING);
    return saved === null ? this.defaultEnabled : saved === 'true';
  }

  setEnabled(enabled: boolean): void {
    this.store.setSetting(SETTING, String(enabled));
  }

  async status(): Promise<AiStatus> {
    const { ready, message } = await this.ai.health();
    return { enabled: this.enabled(), ready, provider: this.ai.provider, baseUrl: this.ai.cfg.baseUrl, model: this.ai.cfg.model, message };
  }

  /** The bug matcher for an assessment run: null when the AI is off, or on but not ready (`note` says why). */
  async forAssessment(): Promise<{ matcher: AiBugMatcher | null; note: string | null }> {
    if (!this.enabled()) return { matcher: null, note: null };
    const { ready, message } = await this.ai.health();
    return ready ? { matcher: this.matcher, note: null } : { matcher: null, note: `AI matching skipped: ${message}` };
  }
}
