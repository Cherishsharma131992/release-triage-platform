import fs from 'fs';
import path from 'path';
import type { TestCase } from '../../../platform/contracts/domain';
import type { HealthCheckResult, TestCaseManagementAdapter } from '../../../platform/contracts/adapters';
import { normalizePriority } from '../../../platform/contracts/priority';
import { testRailCaseUrl } from './testRail';

export interface LocalCasesConfig {
  /** Test cases as written for `npm run testrail:import` (e.g. applications/demo-shop/test-cases/test-cases.json). */
  casesFile: string;
  /** Their TestRail IDs (written by the import): { "DEMO-T1": "C46", … }. */
  keyMapFile: string;
  /** For links to the cases in TestRail. */
  baseUrl?: string;
}

export function localCasesConfigFromEnv(env: NodeJS.ProcessEnv): LocalCasesConfig | null {
  const casesFile = env.TESTRAIL_FALLBACK_CASES?.trim();
  if (!casesFile) return null;
  return {
    casesFile: path.resolve(casesFile),
    // Default: the application's mapping folder next to its test-cases folder.
    keyMapFile: path.resolve(env.TESTRAIL_KEY_MAP_FILE?.trim() || path.join(path.dirname(path.resolve(casesFile)), '..', 'mapping', 'testrail-key-map.json')),
    baseUrl: env.TESTRAIL_URL?.trim() || undefined,
  };
}

/** The local test cases keyed by TestRail ID (C46 …), as TestRail would return them. */
export function loadLocalCases(cfg: LocalCasesConfig): Map<string, TestCase> {
  const cases = JSON.parse(fs.readFileSync(cfg.casesFile, 'utf8')) as Array<TestCase & { priority: string }>;
  const keyMap = JSON.parse(fs.readFileSync(cfg.keyMapFile, 'utf8')) as Record<string, string>;
  const out = new Map<string, TestCase>();
  for (const c of cases) {
    const key = keyMap[c.key];
    if (!key) continue;
    const id = Number(key.replace(/^C/i, ''));
    out.set(key.toUpperCase(), {
      ...c,
      key: key.toUpperCase(),
      priority: normalizePriority(c.priority),
      labels: c.labels ?? [],
      url: cfg.baseUrl ? testRailCaseUrl(cfg.baseUrl, id) : null,
    });
  }
  return out;
}

/** A short reason from a TestRail error, whose body can be a whole HTML page (e.g. the expired-trial popup). */
export function shortReason(message: string): string {
  if (/trial has expired/i.test(message)) return 'the TestRail trial has expired';
  const status = /HTTP (\d{3})/.exec(message)?.[1];
  const text = message.replace(/<[^>]+>/g, ' ').replace(/\\n|\s+/g, ' ').trim();
  return status && text.length > 140 ? `TestRail answered HTTP ${status}` : text.slice(0, 140);
}

/**
 * TestRail, with the local copy of its test cases for when TestRail cannot be reached (expired trial, outage,
 * wrong credentials). The integration then shows as degraded with the reason, and failures are still re-run
 * through Playwright MCP with the local steps.
 */
export class TestRailWithLocalFallback implements TestCaseManagementAdapter {
  readonly name: string;
  readonly adapter: string;
  private local?: Map<string, TestCase>;
  private primaryDown: string | null = null;

  constructor(private readonly primary: TestCaseManagementAdapter, private readonly cfg: LocalCasesConfig) {
    this.name = primary.name;
    this.adapter = primary.adapter;
  }

  private localCases(): Map<string, TestCase> {
    this.local ??= loadLocalCases(this.cfg);
    return this.local;
  }

  private fallbackMessage(reason: string): string {
    return `TestRail unavailable (${reason}): test cases read from the local copy ${path.basename(this.cfg.casesFile)}`;
  }

  async healthCheck(): Promise<HealthCheckResult & { degraded?: boolean }> {
    const r = await this.primary.healthCheck().catch((err: Error) => ({ ok: false, message: err.message }));
    if (r.ok) {
      this.primaryDown = null;
      return r;
    }
    this.primaryDown = shortReason(r.message ?? 'unreachable');
    try {
      this.localCases();
    } catch (err) {
      return { ok: false, message: `${r.message} (local copy unreadable: ${(err as Error).message})` };
    }
    return { ok: true, degraded: true, message: this.fallbackMessage(this.primaryDown) };
  }

  async getTestCases(keys: string[]): Promise<TestCase[]> {
    if (!this.primaryDown) {
      try {
        return await this.primary.getTestCases(keys);
      } catch (err) {
        this.primaryDown = shortReason((err as Error).message);
      }
    }
    const local = this.localCases();
    return [...new Set(keys)].map((k) => local.get(k.toUpperCase())).filter((c): c is TestCase => !!c);
  }
}
