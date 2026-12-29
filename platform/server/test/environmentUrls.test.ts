import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactSink, RevalidationRequest } from '../../contracts/adapters';
import type { TestCase } from '../../contracts/domain';
import { appEnvironment, urlMatchesEnvironment } from '../../contracts/environments';
import { EnvironmentUrlError, PlaywrightMcpAdapter, type PlaywrightMcpConfig } from '../../../integrations/revalidation/playwright-mcp/playwrightMcp';
import { createApp } from '../src/app';
import { sameInfrastructureFailure } from '../src/pipeline/revalidation';
import { testContext } from './helpers';

const DEV = 'http://develop.shop.localhost:4101';
const STAGING = 'http://staging.shop.localhost:4102';

function mcp(cfg: Partial<PlaywrightMcpConfig> = {}) {
  return new PlaywrightMcpAdapter(
    { serverUrl: null, baseUrl: null, baseUrls: { develop: DEV, staging: STAGING }, executablePath: null, extraArgs: [], stepTimeoutMs: 1000, headless: true, stepDelayMs: 0, ...cfg },
    {} as ArtifactSink,
  );
}
const testCase = (...actions: string[]) =>
  ({ key: 'DEMO-T1', steps: actions.map((action, i) => ({ index: i + 1, action, expected: '' })) }) as unknown as TestCase;
const urls = (a: PlaywrightMcpAdapter, tc: TestCase, env: string | null) =>
  a.plan(tc, env).filter((x) => x.tool === 'browser_navigate').map((x) => x.args.url);

describe('environment names and URLs', () => {
  it('maps environment names to Develop and Staging', () => {
    expect(['develop', 'Dev', 'DEVELOPMENT'].map(appEnvironment)).toEqual(['develop', 'develop', 'develop']);
    expect(['staging', 'Stage'].map(appEnvironment)).toEqual(['staging', 'staging']);
    expect(['local-demo', 'production', '', null].map(appEnvironment)).toEqual([null, null, null, null]);
  });

  it('needs "dev"/"develop" or "staging" as a word of the URL host or path', () => {
    for (const u of [DEV, 'https://dev.myapp.com', 'https://myapp-dev.example.com/login', 'https://myapp.com/develop/']) expect(urlMatchesEnvironment(u, 'develop')).toBe(true);
    for (const u of [STAGING, 'https://myapp.com/devices', 'https://devops.myapp.com', 'http://127.0.0.1:4100']) expect(urlMatchesEnvironment(u, 'develop')).toBe(false);
    expect(urlMatchesEnvironment('https://staging.myapp.com', 'staging')).toBe(true);
    expect(urlMatchesEnvironment(DEV, 'staging')).toBe(false);
  });
});

describe('Playwright MCP re-runs per environment', () => {
  it('opens relative steps on the chosen environment\'s application URL', () => {
    const tc = testCase('Navigate to /login', 'Click button "Sign in"');
    expect(urls(mcp(), tc, 'develop')).toEqual([`${DEV}/login`]);
    expect(urls(mcp(), tc, 'staging')).toEqual([`${STAGING}/login`]);
  });

  it('fills in {environment} for other services of the environment', () => {
    const tc = testCase('Navigate to http://inventory.{environment}.shop.localhost:4199/health');
    expect(urls(mcp(), tc, 'Develop')).toEqual(['http://inventory.develop.shop.localhost:4199/health']);
    expect(urls(mcp(), tc, 'staging')).toEqual(['http://inventory.staging.shop.localhost:4199/health']);
  });

  it('refuses a step URL that is not in the environment', () => {
    expect(() => mcp().plan(testCase('Navigate to http://127.0.0.1:4199/health'), 'develop')).toThrow(EnvironmentUrlError);
    expect(() => mcp().plan(testCase(`Navigate to ${STAGING}/cart`), 'develop')).toThrow(/Step 1 opens .* is not a Develop URL: it must contain "dev" or "develop"/);
    expect(urls(mcp(), testCase(`Navigate to ${STAGING}/cart`), 'staging')).toEqual([`${STAGING}/cart`]);
  });

  it('refuses an environment without a URL, or whose URL does not name it', () => {
    expect(() => mcp({ baseUrls: { staging: STAGING } }).plan(testCase('Navigate to /'), 'develop')).toThrow(/No Develop application URL: set PLAYWRIGHT_BASE_URL_DEVELOP/);
    expect(() => mcp({ baseUrls: { staging: 'http://127.0.0.1:4100' } }).plan(testCase('Navigate to /'), 'staging')).toThrow(/PLAYWRIGHT_BASE_URL_STAGING: .* must contain "staging"/);
    // The single PLAYWRIGHT_BASE_URL is used for an environment it names.
    expect(urls(mcp({ baseUrls: {}, baseUrl: 'https://staging.myapp.com' }), testCase('Navigate to /'), 'staging')).toEqual(['https://staging.myapp.com/']);
  });

  it('keeps PLAYWRIGHT_BASE_URL for other environments', () => {
    expect(urls(mcp({ baseUrl: 'http://127.0.0.1:4100' }), testCase('Navigate to /cart', 'Navigate to http://127.0.0.1:4199/health'), 'local-demo'))
      .toEqual(['http://127.0.0.1:4100/cart', 'http://127.0.0.1:4199/health']);
  });

  it('lists each environment\'s URL and reports only environment problems before a run', () => {
    expect(mcp({ baseUrls: { develop: DEV } }).environmentUrls()).toEqual([
      { environment: 'develop', label: 'Develop', url: DEV, problem: null },
      { environment: 'staging', label: 'Staging', url: null, problem: expect.stringContaining('PLAYWRIGHT_BASE_URL_STAGING') },
    ]);
    expect(mcp().preflight(testCase('Navigate to http://127.0.0.1:4199/health'), 'develop')).toMatch(/not a Develop URL/);
    expect(mcp().preflight(testCase('Navigate to /'), 'develop')).toBeNull();
    // Steps outside the step grammar still fail the attempt itself, as before.
    expect(mcp().preflight(testCase('Log in as any user'), 'develop')).toBeNull();
  });

  it('treats 127.0.0.1 and *.localhost on the same port as the same host', () => {
    expect(sameInfrastructureFailure('net::ERR_CONNECTION_REFUSED at http://inventory.develop.shop.localhost:4199/health', 'connect ECONNREFUSED 127.0.0.1:4199')).toBe(true);
    expect(sameInfrastructureFailure('net::ERR_CONNECTION_REFUSED at http://inventory.develop.shop.localhost:5000/health', 'connect ECONNREFUSED 127.0.0.1:4199')).toBe(false);
  });
});

describe('assessment with environment URLs', () => {
  it('passes the run\'s environment to each re-run', async () => {
    const ctx = testContext();
    const rerun = vi.spyOn(ctx.adapters.revalidation, 'runTestCase');
    await ctx.service.assess('exec-2.14.0-rc.3');
    expect(rerun).toHaveBeenCalled();
    expect(rerun.mock.calls.every(([req]) => (req as RevalidationRequest).environment === 'staging')).toBe(true);
  });

  it('does not re-run a failure the environment refuses, and keeps Playwright MCP available for the rest', async () => {
    const ctx = testContext();
    ctx.adapters.revalidation.preflight = (tc) => (tc.key === 'SHOP-T120' ? 'Step 1 opens http://127.0.0.1:4199/ is not a Staging URL: it must contain "staging".' : null);
    const rerun = vi.spyOn(ctx.adapters.revalidation, 'runTestCase');
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const f = a.failures.find((x) => x.testCaseKey === 'SHOP-T120')!;
    expect(f.validation.status).toBe('INCONCLUSIVE');
    expect(f.validation.summary).toBe('Not re-run in Playwright MCP: Step 1 opens http://127.0.0.1:4199/ is not a Staging URL: it must contain "staging".');
    expect(rerun.mock.calls.some(([req]) => (req as RevalidationRequest).testCase.key === 'SHOP-T120')).toBe(false);
    expect(rerun).toHaveBeenCalled();
    expect(a.integrations.find((i) => i.adapter === ctx.adapters.revalidation.adapter)?.status).toBe('OK');
  });

  it('serves each environment\'s re-run URL to the upload dialog', async () => {
    const ctx = testContext();
    ctx.adapters.revalidation.environmentUrls = () => mcp().environmentUrls();
    const res = await request(createApp({ ...ctx, webDist: undefined })).get('/api/revalidation/environments').expect(200);
    expect(res.body.environments.map((e: { label: string; url: string }) => `${e.label} ${e.url}`)).toEqual([`Develop ${DEV}`, `Staging ${STAGING}`]);
  });
});
