import { describe, expect, it, vi } from 'vitest';
import type { RevalidationRequest } from '../../contracts/adapters';
import { testContext } from './helpers';

const EXEC = 'exec-2.14.0-rc.3';
// The original run of SHOP-T405 failed with "Payment failed"; the Playwright MCP re-run shows the real cause, open bug SHOP-1301.
const RERUN_ERROR =
  'Error: checkout order total excludes the regional VAT tax for the EU shipping address; order total shows the net amount';

function withRerunError(ctx: ReturnType<typeof testContext>, testCaseKey: string, errorMessage: string) {
  const real = ctx.adapters.revalidation.runTestCase.bind(ctx.adapters.revalidation);
  return vi.spyOn(ctx.adapters.revalidation, 'runTestCase').mockImplementation(async (req: RevalidationRequest) => {
    const run = await real(req);
    return req.testCase.key === testCaseKey && run.status === 'failed' ? { ...run, errorMessage } : run;
  });
}

/** Searches for open defects (the closed-bug search for "Reopen existing bug" is counted separately). */
const openSearches = (search: { mock: { calls: Array<[{ openOnly: boolean }]> } }) => search.mock.calls.filter(([q]) => q.openOnly).length;

describe('second Jira search with the Playwright MCP re-run error', () => {
  it('links the failure to the open defect that matches the re-run error', async () => {
    const ctx = testContext();
    withRerunError(ctx, 'SHOP-T405', RERUN_ERROR);
    const search = vi.spyOn(ctx.adapters.defects, 'searchIssues');

    const a = await ctx.service.assess(EXEC);
    const f = a.failures.find((x) => x.testCaseKey === 'SHOP-T405')!;

    expect(f.category).toBe('KNOWN_OPEN_DEFECT');
    expect(f.jira?.issue.key).toBe('SHOP-1301');
    expect(f.jira?.reasons[0]).toMatch(/second Jira search with the error from Playwright MCP re-run attempt \d/);
    expect(f.validation.status).not.toBe('NOT_REQUIRED'); // the real re-run result is kept
    expect(f.validation.attempts.length).toBeGreaterThan(0);
    expect(f.potentialGenuineDefect).toBe(false); // no "Report bug in Jira" for an already tracked defect
    expect(a.defects.find((d) => d.issue.key === 'SHOP-1301')!.linkedTestCases).toContain('SHOP-T405');
    expect(openSearches(search)).toBe(2); // first search + one fresh search for all re-run errors
  });

  it('keeps the failure as new without Jira when the re-run error matches nothing', async () => {
    const ctx = testContext();
    const a = await ctx.service.assess(EXEC);
    const f = a.failures.find((x) => x.testCaseKey === 'SHOP-T405')!;
    expect(f.category).toBe('NEW_NO_JIRA');
    expect(f.jira).toBeNull();
    expect(f.validation.status).toBe('REPRODUCED');
  });

  it('does not search again when no failure was re-run with a failing result', async () => {
    const ctx = testContext();
    vi.spyOn(ctx.adapters.revalidation, 'runTestCase').mockImplementation(async () => ({
      status: 'passed', durationMs: 1000, errorMessage: null, stackTrace: null, attachments: [],
    }));
    const search = vi.spyOn(ctx.adapters.defects, 'searchIssues');
    await ctx.service.assess(EXEC);
    expect(openSearches(search)).toBe(1);
    // Closed bugs (for "Reopen existing bug") are searched once per assessment, separately.
    expect(search.mock.calls.filter(([q]) => !q.openOnly)).toHaveLength(1);
  });
});
