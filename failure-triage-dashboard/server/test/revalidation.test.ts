import { describe, expect, it } from 'vitest';
import type { RevalidationAdapter, RevalidationRun } from '../../contracts/adapters';
import { revalidate, sameInfrastructureFailure, sameUnmetExpectation } from '../src/pipeline/revalidation';
import type { TestCase } from '../../contracts/domain';

const ORIGINAL = 'Error: expect(locator).toHaveText(expected) failed\n\nLocator: locator(\'#vat\')\nExpected: "€76.00"\nReceived: "€40.00"';
const tc = { key: 'DEMO-T6', steps: [] } as unknown as TestCase;

function adapter(runs: Array<Partial<RevalidationRun> | Error>): RevalidationAdapter {
  let i = 0;
  return {
    name: 'fake',
    adapter: 'fake',
    healthCheck: async () => ({ ok: true }),
    runTestCase: async () => {
      const r = runs[i++ % runs.length];
      if (r instanceof Error) throw r;
      return { status: 'failed', durationMs: 1, errorMessage: null, stackTrace: null, attachments: [], ...r };
    },
  };
}

const target = { executionId: 'e', testCase: tc, errorMessage: ORIGINAL, stackTrace: null, originalSignature: 'x' };
const opts = { attempts: 3, similarityThreshold: 0.75 };
const MCP_FAIL = { status: 'failed' as const, errorMessage: 'Step 4 (Expected: "€76.00" is visible) failed: TimeoutError: Timeout 10000ms exceeded.' };

describe('revalidate', () => {
  it('treats the same unmet expectation from MCP as a reproduction', async () => {
    const r = await revalidate(adapter([MCP_FAIL]), target, opts);
    expect(r.status).toBe('REPRODUCED');
    expect(r.attempts[0].similarityToOriginal).toBe(0.9);
  });

  it('detects intermittent, different, not reproduced and inconclusive outcomes', async () => {
    expect((await revalidate(adapter([MCP_FAIL, { status: 'passed' }]), target, opts)).status).toBe('INTERMITTENT');
    expect((await revalidate(adapter([{ errorMessage: 'Step 1 (Navigate to /cart) failed: net::ERR_ABORTED "page"' }]), target, opts)).status).toBe('DIFFERENT_FAILURE');
    expect((await revalidate(adapter([{ status: 'passed' }]), target, opts)).status).toBe('NOT_REPRODUCED');
    expect((await revalidate(adapter([new Error('MCP down')]), target, opts)).status).toBe('INCONCLUSIVE');
  });

  it('matches an expectation the original quoted with single quotes (Playwright locator)', async () => {
    // C49: the runner quotes the locator name with single quotes, the MCP step with double quotes.
    const original =
      "Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole('heading', { name: 'Desk Lamp' })\nExpected: visible\nTimeout: 3000ms\nError: element(s) not found";
    const rerun = 'Step 1 (Expected: "Desk Lamp" is visible) failed: TimeoutError: Timeout 10000ms exceeded.';
    expect(sameUnmetExpectation(rerun, original)).toBe(true);
    const r = await revalidate(adapter([{ status: 'failed', errorMessage: rerun }]), { ...target, errorMessage: original }, opts);
    expect(r.status).toBe('REPRODUCED');
    // A different missing element is still a different failure.
    expect(sameUnmetExpectation('Step 1 (Expected: "Office Chair" is visible) failed: TimeoutError', original)).toBe(false);
  });

  it('requires every quoted value to appear in the original', () => {
    expect(sameUnmetExpectation('Expected "€76.00" and "€476.00"', ORIGINAL)).toBe(false);
    expect(sameUnmetExpectation('no quotes here', ORIGINAL)).toBe(false);
  });
});

describe('same infrastructure failure, worded differently', () => {
  const API = 'Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:4199\nCall log:\n  - → GET http://127.0.0.1:4199/health';
  const BROWSER = 'Step 1 (Navigate to http://127.0.0.1:4199/health) failed: Error: browserBackend.callTool: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/health';

  it('matches the API client and browser wording of the same outage', () => {
    expect(sameInfrastructureFailure(BROWSER, API)).toBe(true);
    expect(sameInfrastructureFailure('getaddrinfo ENOTFOUND inventory.internal', 'net::ERR_NAME_NOT_RESOLVED at https://inventory.internal/')).toBe(true);
  });

  it('does not match another kind of failure or another host', () => {
    expect(sameInfrastructureFailure('net::ERR_NAME_NOT_RESOLVED at http://127.0.0.1:4199/', API)).toBe(false);
    expect(sameInfrastructureFailure('net::ERR_CONNECTION_REFUSED at http://127.0.0.1:5000/', API)).toBe(false);
    expect(sameInfrastructureFailure('Step 2 (Expected: "ok" is visible) failed: TimeoutError', API)).toBe(false);
    expect(sameInfrastructureFailure(BROWSER, ORIGINAL)).toBe(false);
  });

  it('counts the outage on re-run as a reproduction', async () => {
    const r = await revalidate(adapter([{ errorMessage: BROWSER }]), { ...target, errorMessage: API }, opts);
    expect(r.status).toBe('REPRODUCED');
    expect(r.attempts[0].similarityToOriginal).toBe(0.9);
  });
});
