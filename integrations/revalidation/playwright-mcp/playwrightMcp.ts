import os from 'os';
import path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Attachment } from '../../../platform/contracts/domain';
import type { ArtifactSink } from '../../../platform/contracts/adapters';
import type { HealthCheckResult, RevalidationAdapter, RevalidationEnvironmentUrl, RevalidationRequest, RevalidationRun } from '../../../platform/contracts/adapters';
import type { TestCase } from '../../../platform/contracts/domain';
import { APP_ENVIRONMENTS, appEnvironment, environmentInfo, environmentUrlProblem, type AppEnvironment } from '../../../platform/contracts/environments';
import { planTestCase, type McpAction } from './stepPlan';

export interface PlaywrightMcpConfig {
  /** Streamable HTTP endpoint of a running Playwright MCP server; when unset a local `@playwright/mcp` is spawned per attempt. */
  serverUrl: string | null;
  /** Application URL for runs whose environment is neither Develop nor Staging (PLAYWRIGHT_BASE_URL). */
  baseUrl: string | null;
  /** Application URL per environment: PLAYWRIGHT_BASE_URL_DEVELOP / PLAYWRIGHT_BASE_URL_STAGING. */
  baseUrls?: Partial<Record<AppEnvironment, string | null>>;
  executablePath: string | null;
  extraArgs: string[];
  stepTimeoutMs: number;
  /** Spawned browser is headed (visible) unless PLAYWRIGHT_MCP_HEADLESS=true, e.g. on CI or a server without a display. */
  headless: boolean;
  /** Pause between steps, e.g. to follow a headed re-run. */
  stepDelayMs: number;
}

export function playwrightMcpConfigFromEnv(env: NodeJS.ProcessEnv): PlaywrightMcpConfig {
  return {
    serverUrl: env.PLAYWRIGHT_MCP_URL?.trim() || null,
    baseUrl: env.PLAYWRIGHT_BASE_URL?.trim() || null,
    baseUrls: { develop: env.PLAYWRIGHT_BASE_URL_DEVELOP?.trim() || null, staging: env.PLAYWRIGHT_BASE_URL_STAGING?.trim() || null },
    executablePath: env.PLAYWRIGHT_MCP_EXECUTABLE_PATH?.trim() || null,
    extraArgs: (env.PLAYWRIGHT_MCP_ARGS ?? '').split(' ').filter(Boolean),
    stepTimeoutMs: Number(env.PLAYWRIGHT_MCP_STEP_TIMEOUT_MS ?? 60_000),
    headless: (env.PLAYWRIGHT_MCP_HEADLESS ?? 'false').toLowerCase() === 'true',
    stepDelayMs: Number(env.PLAYWRIGHT_MCP_STEP_DELAY_MS ?? 0),
  };
}

interface ToolResult {
  isError?: boolean;
  content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
}

/** Errors where the browser itself could not run: the attempt is inconclusive, not a test failure. */
const BROWSER_START_ERROR = /initializeServer|browserType\.launch|Executable doesn't exist|distribution '[^']+' is not found|Failed to launch|Target page, context or browser has been closed/i;

/** A re-run that may not start for the run's environment (no URL for it, or a URL outside it). */
export class EnvironmentUrlError extends Error {}

const textOf = (r: ToolResult) => (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
const errorOf = (r: ToolResult) => textOf(r).replace(/^### Error\s*/, '').trim();

/**
 * Re-executes approved Zephyr test cases through a Playwright MCP server.
 * Steps are translated deterministically (see stepPlan.ts); a step outside the grammar makes the run inconclusive
 * rather than guessed.
 */
export class PlaywrightMcpAdapter implements RevalidationAdapter {
  readonly name = 'Playwright MCP';
  readonly adapter = 'playwright-mcp';

  constructor(private readonly cfg: PlaywrightMcpConfig, private readonly artifacts: ArtifactSink) {}

  private async connect(): Promise<Client> {
    const client = new Client({ name: 'release-triage-platform', version: '0.1.0' });
    if (this.cfg.serverUrl) {
      await client.connect(new StreamableHTTPClientTransport(new URL(this.cfg.serverUrl)));
    } else {
      const cli = path.join(path.dirname(require.resolve('@playwright/mcp/package.json')), 'cli.js');
      const args = [cli, ...(this.cfg.headless ? ['--headless'] : []), '--isolated', '--output-dir', path.join(os.tmpdir(), 'playwright-mcp'), ...this.cfg.extraArgs];
      if (this.cfg.executablePath) args.push('--executable-path', this.cfg.executablePath);
      await client.connect(new StdioClientTransport({ command: process.execPath, args, stderr: 'ignore' }));
    }
    return client;
  }

  async healthCheck(): Promise<HealthCheckResult> {
    let client: Client | null = null;
    try {
      client = await this.connect();
      const { tools } = await client.listTools();
      const missing = ['browser_navigate', 'browser_click', 'browser_type', 'browser_wait_for', 'browser_take_screenshot'].filter(
        (t) => !tools.some((x) => x.name === t),
      );
      if (missing.length) return { ok: false, message: `Playwright MCP server lacks tools: ${missing.join(', ')}` };
      const probe = (await client.callTool({ name: 'browser_navigate', arguments: { url: 'about:blank' } })) as ToolResult;
      if (probe.isError) return { ok: false, message: `Playwright MCP could not start the browser: ${errorOf(probe).split('\n')[0]}` };
      return { ok: true };
    } catch (err) {
      return { ok: false, message: `Playwright MCP unreachable: ${(err as Error).message}` };
    } finally {
      await client?.close().catch(() => {});
    }
  }

  /** The environment-specific application URL, or the legacy PLAYWRIGHT_BASE_URL when it names the environment. */
  private environmentUrl(env: AppEnvironment): RevalidationEnvironmentUrl {
    const info = environmentInfo(env);
    const own = this.cfg.baseUrls?.[env] ?? null;
    const legacy = this.cfg.baseUrl && !environmentUrlProblem(this.cfg.baseUrl, env) ? this.cfg.baseUrl : null;
    const url = own ?? legacy;
    const problem = !url
      ? `No ${info.label} application URL: set ${info.setting} in .env to an address that contains ${info.keyword}`
      : environmentUrlProblem(url, env)?.replace(/^/, `${info.setting}: `) ?? null;
    return { environment: env, label: info.label, url, problem };
  }

  environmentUrls(): RevalidationEnvironmentUrl[] {
    return APP_ENVIRONMENTS.map((e) => this.environmentUrl(e.value));
  }

  /**
   * The MCP actions for a test case in the run's environment. For Develop and Staging, relative steps open that
   * environment's application URL and every URL opened must contain its keyword; other environments use PLAYWRIGHT_BASE_URL.
   * `{environment}` in a step becomes the environment's name, for other services per environment
   * (e.g. https://api.{environment}.myapp.com/health).
   */
  plan(testCase: TestCase, environment: string | null | undefined): McpAction[] {
    const env = appEnvironment(environment);
    const name = env ?? environment?.trim().toLowerCase();
    const steps = name ? testCase.steps.map((s) => ({ ...s, action: s.action.replace(/\{environment\}/gi, name) })) : testCase.steps;
    if (!env) return planTestCase(steps, this.cfg.baseUrl);
    const { url, problem, label } = this.environmentUrl(env);
    if (problem) throw new EnvironmentUrlError(problem);
    const plan = planTestCase(steps, url);
    for (const a of plan) {
      if (a.tool !== 'browser_navigate') continue;
      const wrong = environmentUrlProblem(String(a.args.url), env);
      if (wrong) throw new EnvironmentUrlError(`Step ${a.step} opens ${wrong}. Use a path such as /login, which opens the ${label} application URL.`);
    }
    return plan;
  }

  preflight(testCase: TestCase, environment: string | null): string | null {
    try {
      this.plan(testCase, environment);
      return null;
    } catch (err) {
      // Steps outside the grammar keep failing the attempt as before; only environment problems are reported here.
      return err instanceof EnvironmentUrlError ? err.message : null;
    }
  }

  async runTestCase(req: RevalidationRequest): Promise<RevalidationRun> {
    const plan = this.plan(req.testCase, req.environment);
    const id = `pw-${req.executionId}-${req.testCase.key}-attempt${req.attempt}-${Date.now()}`;
    const log: string[] = [];
    const trace: Array<{ step: number; action: string; tool: string; status: 'passed' | 'failed' | 'skipped'; ms: number }> = [];
    const started = Date.now();
    const client = await this.connect();
    let failure: { action: McpAction; message: string } | null = null;
    const attachments: Attachment[] = [];
    try {
      for (const action of plan) {
        if (failure) {
          trace.push({ step: action.step, action: action.description, tool: action.tool, status: 'skipped', ms: 0 });
          continue;
        }
        if (this.cfg.stepDelayMs > 0) await new Promise((r) => setTimeout(r, this.cfg.stepDelayMs));
        const t0 = Date.now();
        log.push(`mcp> ${action.tool} ${JSON.stringify(action.args)}`);
        const res = (await client.callTool({ name: action.tool, arguments: action.args }, undefined, { timeout: this.cfg.stepTimeoutMs })) as ToolResult;
        const ok = !res.isError;
        if (!ok && BROWSER_START_ERROR.test(errorOf(res))) {
          throw new Error(`Playwright MCP could not start the browser: ${errorOf(res).split('\n')[0]}`);
        }
        log.push(ok ? textOf(res).split('\n').slice(0, 6).join('\n') : `ERROR ${errorOf(res)}`);
        trace.push({ step: action.step, action: action.description, tool: action.tool, status: ok ? 'passed' : 'failed', ms: Date.now() - t0 });
        if (!ok) failure = { action, message: errorOf(res) };
      }
      const shot = (await client.callTool({ name: 'browser_take_screenshot', arguments: { type: 'png' } })) as ToolResult;
      const image = shot.content?.find((c) => c.type === 'image' && c.data);
      if (image?.data) {
        this.artifacts.putArtifact({ id: `${id}-screenshot.png`, name: 'revalidation-screenshot.png', contentType: image.mimeType ?? 'image/png', content: image.data, encoding: 'base64' });
        attachments.push({ id: `${id}-screenshot.png`, name: 'Re-execution screenshot', contentType: image.mimeType ?? 'image/png', kind: 'screenshot' });
      }
      if (this.cfg.serverUrl) await client.callTool({ name: 'browser_close', arguments: {} }).catch(() => {});
    } finally {
      await client.close().catch(() => {});
    }
    const errorMessage = failure ? `Step ${failure.action.step} (${failure.action.description}) failed: ${failure.message.split('\n')[0]}` : null;
    log.push(failure ? `RESULT failed at step ${failure.action.step}` : 'RESULT passed');
    this.artifacts.putArtifact({ id: `${id}-trace.json`, name: 'trace.json', contentType: 'application/json', content: JSON.stringify({ testCase: req.testCase.key, attempt: req.attempt, actions: trace }, null, 2) });
    this.artifacts.putArtifact({ id: `${id}-mcp.log`, name: 'mcp-session.log', contentType: 'text/plain', content: log.join('\n') });
    attachments.push(
      { id: `${id}-trace.json`, name: 'Re-execution trace', contentType: 'application/json', kind: 'trace' },
      { id: `${id}-mcp.log`, name: 'MCP session log', contentType: 'text/plain', kind: 'log' },
    );
    return {
      status: failure ? 'failed' : 'passed',
      durationMs: Date.now() - started,
      errorMessage,
      stackTrace: failure ? failure.message : null,
      attachments,
    };
  }
}
