import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import type { TestCaseManagementAdapter } from '../../../failure-triage-dashboard/contracts/adapters';
import type { TestCase } from '../../../failure-triage-dashboard/contracts/domain';
import { plugins } from '..';
import { loadLocalCases, shortReason, TestRailWithLocalFallback, type LocalCasesConfig } from '../localFallback';

const root = path.join(__dirname, '..', '..', '..');
const cfg: LocalCasesConfig = {
  casesFile: path.join(root, 'applications', 'demo-shop', 'test-cases', 'test-cases.json'),
  keyMapFile: path.join(__dirname, '..', 'mapping', 'testrail-key-map.json'),
  baseUrl: 'https://demo.testrail.io',
};
const EXPIRED =
  'GET https://demo.testrail.io get_projects returned HTTP 503: {"error":"\\n<div class=\\"expired-trial-popup\\">\\n<div>Your Trial Has Expired<\\/div>';

function testRail(opts: { up: boolean; cases?: TestCase[] }): TestCaseManagementAdapter {
  return {
    name: 'TestRail',
    adapter: 'testrail',
    healthCheck: async () => (opts.up ? { ok: true } : { ok: false, message: EXPIRED }),
    getTestCases: vi.fn(async () => {
      if (!opts.up) throw new Error(EXPIRED);
      return opts.cases ?? [];
    }),
  };
}

describe('local copy of the TestRail test cases', () => {
  it('reads test-cases.json under the TestRail IDs from the key map', () => {
    const local = loadLocalCases(cfg);
    const c56 = local.get('C56')!;
    expect(c56.name).toBe('Inventory service is healthy');
    expect(c56.steps[0].action).toBe('Navigate to http://inventory.{environment}.shop.localhost:4199/health');
    expect(c56.playwrightRevalidationApproved).toBe(true);
    expect(c56.url).toBe('https://demo.testrail.io/index.php?/cases/view/56');
    expect(local.get('C91')?.name).toBe('Add Office Chair to the cart');
  });

  it('uses the local copy while TestRail is unavailable, shown as degraded with a short reason', async () => {
    const primary = testRail({ up: false });
    const a = new TestRailWithLocalFallback(primary, cfg);
    expect(await a.healthCheck()).toEqual({
      ok: true,
      degraded: true,
      message: 'TestRail unavailable (the TestRail trial has expired): test cases read from the local copy test-cases.json',
    });
    const cases = await a.getTestCases(['C56', 'C57', 'C9999']);
    expect(cases.map((c) => c.key)).toEqual(['C56', 'C57']);
    expect(primary.getTestCases).not.toHaveBeenCalled();
  });

  it('uses TestRail when it is up, and falls back if a fetch fails', async () => {
    const fromTestRail = { key: 'C56', name: 'from TestRail' } as TestCase;
    const up = new TestRailWithLocalFallback(testRail({ up: true, cases: [fromTestRail] }), cfg);
    expect(await up.healthCheck()).toEqual({ ok: true });
    expect(await up.getTestCases(['C56'])).toEqual([fromTestRail]);

    const flaky = testRail({ up: true });
    flaky.getTestCases = vi.fn(async () => { throw new Error('GET get_case/56 returned HTTP 503'); });
    expect((await new TestRailWithLocalFallback(flaky, cfg).getTestCases(['C56']))[0].name).toBe('Inventory service is healthy');
  });

  it('shortens TestRail errors that carry an HTML page', () => {
    expect(shortReason(EXPIRED)).toBe('the TestRail trial has expired');
    expect(shortReason(`GET x returned HTTP 502: <html>${'x'.repeat(300)}</html>`)).toBe('TestRail answered HTTP 502');
    expect(shortReason('fetch failed')).toBe('fetch failed');
  });

  it('is only used when TESTRAIL_FALLBACK_CASES is set', () => {
    const env = { TESTRAIL_URL: 'https://demo.testrail.io', TESTRAIL_USER: 'u', TESTRAIL_API_KEY: 'k' };
    expect(plugins[0].create(env, undefined as never)).not.toBeInstanceOf(TestRailWithLocalFallback);
    expect(plugins[0].create({ ...env, TESTRAIL_FALLBACK_CASES: cfg.casesFile }, undefined as never)).toBeInstanceOf(TestRailWithLocalFallback);
  });
});
