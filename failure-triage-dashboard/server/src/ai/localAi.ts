/**
 * Local, free, open-source AI through Ollama (https://ollama.com): nothing leaves the machine and there is no API key.
 *
 * - Chat model (default `qwen2.5:7b`, Apache-2.0): judges whether a failure and a Jira bug are the same problem, and
 *   reviews failures the Playwright MCP re-run could not settle.
 * - Embedding model (default `nomic-embed-text`, Apache-2.0): turns failure and bug text into vectors, so bugs worded
 *   differently but meaning the same thing can be short-listed.
 *
 * Setup: install Ollama, then `ollama pull qwen2.5:7b` and `ollama pull nomic-embed-text`.
 */
export interface LocalAiConfig {
  baseUrl: string;
  chatModel: string;
  embedModel: string;
  /** Per chat request; a 7B model on a laptop CPU can take a minute. */
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export function localAiConfigFromEnv(env: NodeJS.ProcessEnv): LocalAiConfig {
  return {
    baseUrl: (env.AI_BASE_URL ?? 'http://localhost:11434').replace(/\/+$/, ''),
    chatModel: env.AI_CHAT_MODEL ?? 'qwen2.5:7b',
    embedModel: env.AI_EMBED_MODEL ?? 'nomic-embed-text',
    timeoutMs: Number(env.AI_TIMEOUT_MS ?? 120_000),
  };
}

export interface LocalAiHealth {
  ready: boolean;
  message: string | null;
}

/** Ollama lists models as `name:tag`; `nomic-embed-text` means `nomic-embed-text:latest`. */
const hasModel = (installed: string[], model: string) => {
  const want = model.includes(':') ? model : `${model}:latest`;
  return installed.some((m) => m === want || m === model);
};

export class LocalAi {
  private readonly fetchImpl: typeof fetch;

  constructor(readonly cfg: LocalAiConfig) {
    this.fetchImpl = cfg.fetchImpl ?? ((...args) => fetch(...args));
  }

  /** Ollama is running and both models are pulled. */
  async health(): Promise<LocalAiHealth> {
    let installed: string[];
    try {
      const body = await this.request<{ models?: Array<{ name: string }> }>('GET', '/api/tags', undefined, 5_000);
      installed = (body.models ?? []).map((m) => m.name);
    } catch {
      return { ready: false, message: `Ollama is not running at ${this.cfg.baseUrl}. Install it from https://ollama.com and start it.` };
    }
    const missing = [this.cfg.chatModel, this.cfg.embedModel].filter((m) => !hasModel(installed, m));
    if (missing.length) return { ready: false, message: `Model(s) not installed: ${missing.map((m) => `ollama pull ${m}`).join(', ')}` };
    return { ready: true, message: null };
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];
    const body = await this.request<{ embeddings: number[][] }>('POST', '/api/embed', { model: this.cfg.embedModel, input: texts });
    if (!Array.isArray(body.embeddings) || body.embeddings.length !== texts.length) throw new Error('Ollama returned no embeddings');
    return body.embeddings;
  }

  /** Chat with JSON output (Ollama `format: "json"`, temperature 0 for repeatable answers). */
  async chatJson<T>(system: string, user: string): Promise<T> {
    const body = await this.request<{ message?: { content?: string } }>('POST', '/api/chat', {
      model: this.cfg.chatModel,
      stream: false,
      format: 'json',
      options: { temperature: 0 },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });
    const raw = body.message?.content ?? '';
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
        headers: payload === undefined ? undefined : { 'content-type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`Ollama ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return (await res.json()) as T;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw new Error(`Ollama did not answer within ${Math.round(timeoutMs / 1000)}s`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
