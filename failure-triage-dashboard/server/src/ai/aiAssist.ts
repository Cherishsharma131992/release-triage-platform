import type { AiStatus } from '../../../contracts/domain';
import type { Store } from '../store/store';
import { AiBugMatcher } from './aiBugMatcher';
import { LocalAi, localAiConfigFromEnv, type LocalAiConfig } from './localAi';

const SETTING = 'ai.enabled';

/**
 * The "Enable AI" switch and the local AI behind it. Off by default (AI_ENABLED=true turns it on until the switch is
 * used); the choice is saved in the database. When on and Ollama is ready, assessments also match Jira bugs by
 * meaning, and failures can be reviewed with "Validate using AI".
 */
export class AiAssist {
  readonly ai: LocalAi;
  readonly matcher: AiBugMatcher;

  constructor(
    private readonly store: Store,
    cfg: LocalAiConfig = localAiConfigFromEnv(process.env),
    private readonly defaultEnabled = /^(1|true|yes)$/i.test(process.env.AI_ENABLED ?? ''),
  ) {
    this.ai = new LocalAi(cfg);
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
    const { baseUrl, chatModel, embedModel } = this.ai.cfg;
    return { enabled: this.enabled(), ready, baseUrl, chatModel, embedModel, message };
  }

  /** The bug matcher for an assessment run: null when the AI is off, or on but not ready (`note` says why). */
  async forAssessment(): Promise<{ matcher: AiBugMatcher | null; note: string | null }> {
    if (!this.enabled()) return { matcher: null, note: null };
    const { ready, message } = await this.ai.health();
    return ready ? { matcher: this.matcher, note: null } : { matcher: null, note: `AI matching skipped: ${message}` };
  }
}
