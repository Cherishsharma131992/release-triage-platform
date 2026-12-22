import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import { scriptFixCategory, scriptLocation, type ScriptFixReport } from '../../contracts/scriptFixes';
import { createApp } from '../src/app';
import { renderScriptFixHtml, scriptFixReportFor } from '../src/report/scriptFixReport';
import type { HistoryRecord } from '../src/store/store';
import { testContext } from './helpers';

const EXEC = 'exec-2.14.0-rc.3';
const find = (r: ScriptFixReport, key: string) => r.groups.flatMap((g) => g.items).find((i) => i.testCaseKey === key);

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess(EXEC);
  return { ctx, a };
}

const past = (executionId: string, executedAt: string, testCaseKey: string, classification: HistoryRecord['classification'], normalizedMessage: string): HistoryRecord => ({
  executionId, release: '2.13.0', build: executionId.replace('exec-', ''), executedAt, testCaseKey,
  signature: `sig-${testCaseKey}`, fingerprint: `fp-${testCaseKey}`, normalizedMessage, errorType: 'TimeoutError', jiraKey: null, classification,
});

describe('script fix category', () => {
  it('sorts automation failures into locator, wait, script, data and flaky fixes', () => {
    expect(scriptFixCategory('AUTOMATION_SCRIPT', "Error: strict mode violation: getByRole('button') resolved to 2 elements").category).toBe('LOCATOR');
    expect(scriptFixCategory('AUTOMATION_SCRIPT', "TypeError: Cannot read properties of undefined (reading 'click')").category).toBe('LOCATOR');
    const timeout = "TimeoutError: locator.click: Timeout 30000ms exceeded.\n - waiting for getByTestId('save')";
    expect(scriptFixCategory('TIMING_SYNC', timeout, 'REPRODUCED').category).toBe('LOCATOR');
    expect(scriptFixCategory('TIMING_SYNC', timeout, 'NOT_REPRODUCED').category).toBe('WAIT_SYNC');
    expect(scriptFixCategory('TIMING_SYNC', 'TimeoutError: locator.click: Timeout <n>ms exceeded.').category).toBe('WAIT_SYNC');
    expect(scriptFixCategory('AUTOMATION_SCRIPT', 'ReferenceError: loginAs is not defined').category).toBe('SCRIPT_ERROR');
    expect(scriptFixCategory('AUTOMATION_SCRIPT', 'Error: expect(locator).toHaveText(expected)\nExpected: "Save"\nReceived: "Save changes"').category).toBe('FUNCTIONALITY_CHANGE');
    expect(scriptFixCategory('TEST_DATA', 'duplicate key value violates unique constraint').category).toBe('TEST_DATA');
    expect(scriptFixCategory('FLAKY', 'Error: expect(received).toBe(expected)').category).toBe('FLAKY');
  });

  it('takes the script path from the first stack frame of the test project', () => {
    const stack = '    at D:\\work\\demo-shop\\automation-scripts\\cart.spec.ts:22:55\n    at /x/node_modules/@playwright/test/lib/worker.js:1:1';
    expect(scriptLocation(stack, null)).toEqual({ location: 'automation-scripts/cart.spec.ts:22', method: null });
  });
});

describe('Scripts to Fix Report', () => {
  it('lists the demo run\'s automation failures by fix category, with script location and earlier runs', async () => {
    const { ctx, a } = await setup();
    const r = scriptFixReportFor(ctx.store, a);

    expect(r.groups.map((g) => g.category)).toEqual(['LOCATOR', 'WAIT_SYNC', 'TEST_DATA']);
    const t610 = find(r, 'SHOP-T610')!;
    expect(t610.category).toBe('LOCATOR');
    expect(t610.location).toBe('tests/pages/ProfilePage.ts:88');
    expect(t610.method).toBe('ProfilePage.uploadAvatar');
    expect(t610.fixes[0]).toContain('setInputFiles()');
    expect(find(r, 'SHOP-T512')!.category).toBe('WAIT_SYNC');
    // Stack frames (node:internal …task_queues) must not count as an asynchronous-result signal.
    expect(find(r, 'SHOP-T512')!.fixes.join(' ')).not.toContain('expect.poll');
    expect(find(r, 'SHOP-T512')!.fixes.join(' ')).toContain('animation');
    expect(find(r, 'SHOP-T803')!.error).toContain('Mailbox poll returned 0 messages');
    expect(find(r, 'SHOP-T215')!.fixes[0]).toContain('SKU-TEST-9981');

    // SHOP-T803 failed as flaky in two earlier runs: wait issue (mailbox polled too early), high priority.
    const t803 = find(r, 'SHOP-T803')!;
    expect(t803.category).toBe('WAIT_SYNC');
    expect(t803.past).toMatchObject({ failedRuns: 2, scriptRuns: 2, releases: ['2.12.0', '2.13.0'] });
    expect(t803.priority).toBe('HIGH');
    expect(r.groups[1].items[0].testCaseKey).toBe('SHOP-T803');

    const excluded = Object.fromEntries(r.notIncluded.map((n) => [n.reason, n.tests]));
    expect(excluded['Environment issue (not a script problem)']).toEqual(['SHOP-T702']);
    expect(excluded['Probable product defect (not a script problem)']).toEqual(['SHOP-T405']);
    expect(excluded['Known Jira product defect (not a script problem)']).toEqual(expect.arrayContaining(['SHOP-T205', 'SHOP-T301', 'SHOP-T402']));
    expect(r.total).toBe(4);
  });

  it('treats a failure verified by hand as a functionality change of the script', async () => {
    const { ctx, a } = await setup();
    const app = createApp({ ...ctx, webDist: undefined });
    const t120 = a.failures.find((f) => f.testCaseKey === 'SHOP-T120')!;
    const res = await request(app).put(`/api/assessments/${a.id}/failures/${encodeURIComponent(t120.id)}/manual-verification`).send({ verified: true }).expect(200);

    const item = find(scriptFixReportFor(ctx.store, res.body.assessment as Assessment), 'SHOP-T120')!;
    expect(item.category).toBe('FUNCTIONALITY_CHANGE');
    expect(item.reason).toContain('Verified by hand');
    expect(item.fixes.join(' ')).toContain('/reset-password\\/confirm/');
  });

  it('lists tests that passed this run but failed for automation reasons in 2+ earlier runs', async () => {
    const { ctx, a } = await setup();
    const msg = 'TimeoutError: locator.click: Timeout <n>ms exceeded. - element is not visible';
    ctx.store.replaceHistoryForExecution('exec-old-1', [past('exec-old-1', '2026-06-01T06:00:00Z', 'SHOP-T999', 'TIMING_SYNC', msg), past('exec-old-1', '2026-06-01T06:00:00Z', 'SHOP-T998', 'TIMING_SYNC', msg)]);
    ctx.store.replaceHistoryForExecution('exec-old-2', [past('exec-old-2', '2026-07-01T06:00:00Z', 'SHOP-T999', 'TIMING_SYNC', msg)]);
    // Runs after this one do not count.
    ctx.store.replaceHistoryForExecution('exec-future', [past('exec-future', '2099-01-01T06:00:00Z', 'SHOP-T998', 'TIMING_SYNC', msg)]);

    const r = scriptFixReportFor(ctx.store, a);
    const t999 = find(r, 'SHOP-T999')!;
    expect(t999).toMatchObject({ inThisRun: false, category: 'WAIT_SYNC', past: { scriptRuns: 2 } });
    expect(t999.reason).toContain('Passed in this run');
    expect(find(r, 'SHOP-T998')).toBeUndefined(); // one earlier run only
  });

  it('serves the report as JSON, HTML and PDF', async () => {
    const { ctx, a } = await setup();
    let html = '';
    const app = createApp({ ...ctx, webDist: undefined, renderPdf: async (h) => ((html = h), Buffer.from('%PDF-1.4 test')) });

    const json = await request(app).get(`/api/assessments/${a.id}/script-fixes`).expect(200);
    expect(json.body.total).toBe(4);
    await request(app).get('/api/assessments/nope/script-fixes').expect(404);

    const pdf = await request(app).get(`/api/assessments/${a.id}/script-fixes.pdf`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('script-fixes-2.14.0-build-2.14.0-rc.3.pdf');
    expect(html).toContain('SCRIPT FIX REPORT');
    expect(html).toContain('Locator issues (1)');
    expect(html).toContain('tests/pages/ProfilePage.ts:88');

    const page = await request(app).get(`/api/assessments/${a.id}/script-fixes.html`).expect(200);
    expect(page.text).toContain('Wait / synchronization issues (2)');
  });

  it('says so when nothing needs fixing', () => {
    const html = renderScriptFixHtml({ assessmentId: 'x', release: '1', build: '1', generatedAt: new Date().toISOString(), pastRunsAnalysed: 0, total: 0, groups: [], notIncluded: [] });
    expect(html).toContain('No automation script needs fixing');
  });
});
