/**
 * AI behind the dashboard's "Enable AI" switch: any OpenAI-compatible chat API, by default OpenRouter's free
 * NVIDIA Nemotron model (`nvidia/nemotron-3-ultra-550b-a55b:free`). Nothing to install; it needs an API key
 * (https://openrouter.ai/keys) in `AI_API_KEY`.
 *
 * Failure and Jira text is sent to the provider. Free OpenRouter models may log prompts, and they are rate limited.
 */
export interface AiClientConfig {
  /** OpenAI-compatible base URL, e.g. https://openrouter.ai/api/v1 */
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Per request; a large free model can take a while to answer. */
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_AI_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';

export function aiConfigFromEnv(env: NodeJS.ProcessEnv): AiClientConfig {
  return {
    baseUrl: (env.AI_BASE_URL ?? OPENROUTER_URL).replace(/\/+$/, ''),
    model: env.AI_MODEL ?? DEFAULT_AI_MODEL,
    apiKey: env.AI_API_KEY ?? env.OPENROUTER_API_KEY ?? '',
    timeoutMs: Number(env.AI_TIMEOUT_MS ?? 120_000),
  };
}

export interface AiHealth {
  ready: boolean;
  message: string | null;
}

/** "OpenRouter" for openrouter.ai, else the host name. */
export function providerName(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname;
    return host.endsWith('openrouter.ai') ? 'OpenRouter' : host;
  } catch {
    return baseUrl;
  }
}

/** Reasoning models may wrap their thinking in <think>…</think> before the answer. */
const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/gi, '');

export class AiClient {
  private readonly fetchImpl: typeof fetch;
  private healthCache: { at: number; value: AiHealth } | null = null;

  constructor(readonly cfg: AiClientConfig) {
    this.fetchImpl = cfg.fetchImpl ?? ((...args) => fetch(...args));
  }

  get provider(): string {
    return providerName(this.cfg.baseUrl);
  }

  /** The API key is set and accepted (checked at most once a minute; OpenRouter's key endpoint costs nothing). */
  async health(): Promise<AiHealth> {
    if (!this.cfg.apiKey) {
      return { ready: false, message: `No API key: set AI_API_KEY in .env (create one at https://openrouter.ai/keys) and restart.` };
    }
    if (this.healthCache && Date.now() - this.healthCache.at < 60_000) return this.healthCache.value;
    let value: AiHealth;
    try {
      // OpenRouter: GET /key describes the key; other OpenAI-compatible APIs: GET /models.
      const path = this.provider === 'OpenRouter' ? '/key' : '/models';
      await this.request('GET', path, undefined, 10_000);
      value = { ready: true, message: null };
    } catch (err) {
      value = { ready: false, message: (err as Error).message };
    }
    this.healthCache = { at: Date.now(), value };
    return value;
  }

  /** One chat completion at temperature 0, answered as a JSON object. */
  async chatJson<T>(system: string, user: string): Promise<T> {
    const body = await this.request<{ choices?: Array<{ message?: { content?: string | null } }> }>('POST', '/chat/completions', {
      model: this.cfg.model,
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });
    const raw = stripThinking(body.choices?.[0]?.message?.content ?? '');
    try {
      return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as T;
    } catch {
      throw new Error('The AI answer was not valid JSON');
    }
  }

  private async request<T>(method: 'GET' | 'POST', path: string, payload?: unknown, timeoutMs = this.cfg.timeoutMs): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        headers: { authorization: `Bearer ${this.cfg.apiKey}`, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(describeError(this.provider, res.status, await res.text()));
      return (await res.json()) as T;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw new Error(`${this.provider} did not answer within ${Math.round(timeoutMs / 1000)}s`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

function describeError(provider: string, status: number, text: string): string {
  let detail = text.slice(0, 200);
  try {
    detail = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? detail;
  } catch {
    // not JSON
  }
  if (status === 401 || status === 403) return `${provider} rejected the API key (${status}): check AI_API_KEY`;
  if (status === 429) return `${provider} rate limit reached (free models allow a limited number of requests per minute and per day); try again later`;
  if (status === 404) return `${provider} does not know the model or URL (${status}): ${detail}`;
  return `${provider} answered ${status}: ${detail}`;
}
