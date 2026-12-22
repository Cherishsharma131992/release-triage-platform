import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { canManuallyVerify, canReportDefect, type Assessment } from '../../contracts/domain';
import { createApp } from '../src/app';
import { canReportBug } from '../src/pipeline/bugReport';
import { buildScriptFixTicketDraft, ticketIssueType } from '../src/pipeline/scriptFixTicket';
import { scriptFixReportFor } from '../src/report/scriptFixReport';
import { testContext } from './helpers';

const EXEC = 'exec-2.14.0-rc.3';
// SHOP-T702 is the demo's environment issue. Its Playwright MCP re-run passes (the service was back), so the tests
// store a copy where the re-run reproduced the outage.

async function setup(reproduceOutage = true) {
  const ctx = testContext();
  const a = await ctx.service.assess(EXEC);
  if (reproduceOutage) {
    const env = a.failures.find((f) => f.testCaseKey === 'SHOP-T702')!;
    env.validation.status = 'REPRODUCED';
    env.validation.attempts = env.validation.attempts.map((x) => ({ ...x, status: 'failed' }));
    ctx.store.saveAssessment(a);
  }
  const app = createApp({ ...ctx, webDist: undefined });
  const failure = (x: Assessment, key: string) => x.failures.find((f) => f.testCaseKey === key)!;
  return { ctx, a, app, failure, url: (x: Assessment, key: string) => `/api/assessments/${x.id}/failures/${encodeURIComponent(failure(x, key).id)}` };
}

describe('environment issues', () => {
  it('can be reported in Jira, not verified manually', async () => {
    const { a, failure } = await setup();
    const env = failure(a, 'SHOP-T702');
    expect(env.finalAnalysis.classification).toBe('ENVIRONMENT');
    expect(canManuallyVerify(env)).toBe(false);
    expect(canReportDefect(env)).toBe(true);
    expect(canReportBug(env)).toBe(true);
    // Other kinds keep their rules.
    expect(canManuallyVerify(failure(a, 'SHOP-T120'))).toBe(true);
    expect(canReportDefect(failure(a, 'SHOP-T215'))).toBe(false);
  });

  it('is not offered when the Playwright MCP re-run passed', async () => {
    const { a, app, failure, url } = await setup(false);
    const env = failure(a, 'SHOP-T702');
    expect(canReportDefect(env)).toBe(false);
    expect(canManuallyVerify(env)).toBe(false);
    const res = await request(app).get(`${url(a, 'SHOP-T702')}/bug-draft`).expect(409);
    expect(res.body.error).toMatch(/did not occur in the Playwright MCP re-run/);
  });

  it('refuses the manual verification toggle', async () => {
    const { a, app, url } = await setup();
    const res = await request(app).put(`${url(a, 'SHOP-T702')}/manual-verification`).send({ verified: true }).expect(409);
    expect(res.body.error).toMatch(/Environment issues are checked by the Playwright MCP re-run/);
  });

  it('prefills an environment bug and links the failure to it once created', async () => {
    const { ctx, a, app, failure, url } = await setup();
    const { draft } = (await request(app).get(`${url(a, 'SHOP-T702')}/bug-draft`).expect(200)).body;
    expect(draft.summary).toMatch(/^\[Environment\] \[SHOP-T702\] /);
    expect(draft.labels).toEqual(['SHOP-T702', 'release-triage', 'automation-failure', 'environment']);
    expect(draft.description).toContain('Classification: environment issue');

    const res = await request(app).post(`${url(a, 'SHOP-T702')}/bug`).send({ draft, attachEvidence: false }).expect(201);
    const updated = res.body.assessment as Assessment;
    const uf = failure(updated, 'SHOP-T702');
    expect(uf.reportedDefect?.key).toBe(res.body.reported.key);
    expect(uf.category).toBe('KNOWN_OPEN_DEFECT');
    expect(ctx.store.getAssessment(a.id)!.failures.find((f) => f.testCaseKey === 'SHOP-T702')!.jira?.issue.key).toBe(res.body.reported.key);
  });
});

describe('Scripts to Fix Report: Jira ticket', () => {
  it('lists every script to fix, by kind of fix, in one ticket', async () => {
    const { ctx, a } = await setup(false);
    const report = scriptFixReportFor(ctx.store, a);
    const options = await ctx.adapters.defects.createOptions!();
    const draft = buildScriptFixTicketDraft(report, options);
    expect(draft.summary).toBe(`Fix ${report.total} automation scripts: release ${a.execution.release}, build ${a.execution.build}`);
    for (const g of report.groups) {
      expect(draft.description).toContain(`## ${g.label} (${g.items.length})`);
      for (const i of g.items) expect(draft.description).toContain(`${i.testCaseKey} ${i.testName}`);
    }
    expect(draft.description).toContain('Suggested fix:');
    // Not matched to later test failures as their defect.
    expect(draft.labels).toEqual(['release-triage', 'automation-script-fix']);
    expect(draft.labels.some((l) => /^SHOP-T/.test(l))).toBe(false);
  });

  it('prefers a Task issue type', () => {
    const o = { tracker: 'Jira', projects: ['SCRUM'], priorities: [], fields: { priority: false, labels: true, components: false, affectsVersions: false, attachments: false } };
    expect(ticketIssueType({ ...o, issueTypes: ['Bug', 'Task', 'Story'] })).toBe('Task');
    expect(ticketIssueType({ ...o, issueTypes: ['Bug'] })).toBe('Bug');
  });

  it('creates the ticket, records it on the assessment and refuses a second one', async () => {
    const { ctx, a, app } = await setup(false);
    const base = `/api/assessments/${a.id}/script-fixes`;
    const { draft } = (await request(app).get(`${base}/ticket-draft`).expect(200)).body;
    const res = await request(app).post(`${base}/ticket`).send({ draft }).expect(201);
    expect(res.body.reported.key).toMatch(/^[A-Z]+-\d+$/);
    expect(res.body.assessment.scriptFixTicket.key).toBe(res.body.reported.key);
    expect(ctx.store.getAssessment(a.id)!.scriptFixTicket?.key).toBe(res.body.reported.key);

    const again = await request(app).get(`${base}/ticket-draft`).expect(409);
    expect(again.body.error).toContain(res.body.reported.key);
    await request(app).post(`${base}/ticket`).send({ draft }).expect(409);

    // The ticket is not a defect of any failure: the next assessment does not match failures to it.
    const next = await ctx.service.assess(EXEC);
    expect(next.failures.some((f) => f.jira?.issue.key === res.body.reported.key)).toBe(false);
  });
});
