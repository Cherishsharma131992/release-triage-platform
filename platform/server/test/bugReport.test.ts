import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import { createApp } from '../src/app';
import { canReportBug, errorHeadline } from '../src/pipeline/bugReport';
import { testContext } from './helpers';

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess('exec-2.14.0-rc.3');
  const app = createApp({ ...ctx, webDist: undefined });
  const failure = (key: string) => a.failures.find((f) => f.testCaseKey === key)!;
  return { ctx, a, app, failure };
}

describe('report bug in Jira', () => {
  it('offers reporting only for new application defects reproduced by Playwright MCP', async () => {
    const { a, failure } = await setup();
    expect(a.failures.filter(canReportBug).map((f) => f.testCaseKey)).toEqual(['SHOP-T405']);
    // Reproduced, but an automation script problem / test data problem: not a bug to report.
    expect(canReportBug(failure('SHOP-T610'))).toBe(false);
    expect(canReportBug(failure('SHOP-T215'))).toBe(false);
  });

  it('prefills the bug from the triage', async () => {
    const { a, app, failure } = await setup();
    const f = failure('SHOP-T405');
    const res = await request(app).get(`/api/assessments/${a.id}/failures/${encodeURIComponent(f.id)}/bug-draft`).expect(200);
    const { draft, options, evidence } = res.body;
    expect(options.issueTypes).toEqual(['Bug']);
    expect(draft.project).toBe(options.projects[0]);
    expect(draft.summary).toBe(`[SHOP-T405] ${f.testName}: expected "Order confirmed", received "Payment failed. Please try again."`);
    expect(draft.labels).toEqual(['SHOP-T405', 'release-triage', 'automation-failure']);
    expect(draft.components).toEqual([f.component]);
    expect(draft.affectsVersions).toEqual([a.execution.release]);
    for (const heading of ['## Steps to reproduce', '## Expected result', '## Actual result', '## Playwright MCP re-validation', '## Environment']) {
      expect(draft.description).toContain(heading);
    }
    expect(draft.description).toContain(a.execution.build);
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence.every((e: { kind: string }) => e.kind === 'screenshot')).toBe(true);
  });

  it('builds a readable reason for the title', () => {
    expect(errorHeadline('Error: expect(page).toHaveURL(expected)\nExpected pattern: /confirm/\nReceived string: "https://x/login"')).toBe('expected /confirm/, received "https://x/login"');
    expect(errorHeadline('Error: expect(received).toContain(expected)\nExpected substring: "shipped"\nReceived string: ""')).toBe('expected "shipped", received ""');
    expect(errorHeadline('Error: connect ECONNREFUSED 10.0.4.17:8443\nmore')).toBe('connect ECONNREFUSED 10.0.4.17:8443');
    expect(errorHeadline(null)).toBe('');
  });

  it('refuses failures that do not qualify', async () => {
    const { a, app, failure } = await setup();
    const res = await request(app).get(`/api/assessments/${a.id}/failures/${encodeURIComponent(failure('SHOP-T610').id)}/bug-draft`).expect(409);
    expect(res.body.error).toMatch(/application defects/);
  });

  it('creates the bug, records it on the failure and refuses a second report', async () => {
    const { ctx, a, app, failure } = await setup();
    const f = failure('SHOP-T405');
    const url = `/api/assessments/${a.id}/failures/${encodeURIComponent(f.id)}`;
    const { draft } = (await request(app).get(`${url}/bug-draft`)).body;
    const edited = { ...draft, summary: 'Order confirmation is not shown after payment', priority: 'Highest' };

    const res = await request(app).post(`${url}/bug`).send({ draft: edited, attachEvidence: true }).expect(201);
    expect(res.body.reported.key).toMatch(/^[A-Z]+-\d+$/);
    expect(res.body.reported.summary).toBe('Order confirmation is not shown after payment');
    expect(res.body.reported.attachments).toBeGreaterThan(0);

    const saved = ctx.store.getAssessment(a.id) as Assessment;
    expect(saved.failures.find((x) => x.id === f.id)!.reportedDefect?.key).toBe(res.body.reported.key);
    expect(res.body.assessment.failures.find((x: { id: string }) => x.id === f.id).reportedDefect.key).toBe(res.body.reported.key);

    const again = await request(app).post(`${url}/bug`).send({ draft: edited, attachEvidence: false }).expect(409);
    expect(again.body.error).toMatch(/Already reported/);

    // The next assessment matches the failure to the new bug through the test case label.
    const next = await ctx.service.assess('exec-2.14.0-rc.3');
    const nf = next.failures.find((x) => x.testCaseKey === 'SHOP-T405')!;
    expect(nf.category).not.toBe('NEW_NO_JIRA');
    expect(nf.jira?.issue.key).toBe(res.body.reported.key);
  });

  it('shows the reported bug under Defect information and re-applies the policy without a Playwright MCP re-run', async () => {
    const { ctx, a, app, failure } = await setup();
    const f = failure('SHOP-T405');
    const url = `/api/assessments/${a.id}/failures/${encodeURIComponent(f.id)}`;
    const { draft } = (await request(app).get(`${url}/bug-draft`)).body;
    const rerun = vi.spyOn(ctx.adapters.revalidation, 'runTestCase');
    const before = ctx.store.listAssessments().length;

    const res = await request(app).post(`${url}/bug`).send({ draft: { ...draft, priority: 'Highest' }, attachEvidence: false }).expect(201);
    const key = res.body.reported.key;
    const updated = res.body.assessment as Assessment;

    expect(rerun).not.toHaveBeenCalled();
    expect(ctx.store.listAssessments()).toHaveLength(before); // updated in place, no new assessment
    expect(updated.id).toBe(a.id);
    const uf = updated.failures.find((x) => x.id === f.id)!;
    expect(uf.category).toBe('KNOWN_OPEN_DEFECT');
    expect(uf.jira?.issue.key).toBe(key);
    expect(uf.validation).toEqual(f.validation); // the earlier Playwright MCP result is kept
    expect(updated.defects.map((d) => d.issue.key)).toContain(key);
    expect(updated.decision.outstandingValidations.join('\n')).toContain(key);
    expect((ctx.store.getAssessment(a.id) as Assessment).defects.map((d) => d.issue.key)).toContain(key);
  });

  it('validates the reviewed form', async () => {
    const { a, app, failure } = await setup();
    const url = `/api/assessments/${a.id}/failures/${encodeURIComponent(failure('SHOP-T405').id)}`;
    const { draft } = (await request(app).get(`${url}/bug-draft`)).body;
    const res = await request(app).post(`${url}/bug`).send({ draft: { ...draft, summary: ' ' } }).expect(400);
    expect(res.body.error).toBe('Summary must be at least 5 characters');
  });
});
