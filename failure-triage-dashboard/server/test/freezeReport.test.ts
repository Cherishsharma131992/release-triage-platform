import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import { reviewState } from '../../contracts/review';
import { createApp } from '../src/app';
import { renderReportHtml } from '../src/report/reportHtml';
import { ReportFrozenError } from '../src/store/store';
import { testContext } from './helpers';

// rc.4 has two pending reviews: SHOP-T120 (verify manually) and SHOP-T301 (open defect SHOP-1192, waiver undecided).
const EXEC = 'exec-2.14.0-rc.4';

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess(EXEC);
  const app = createApp({ ...ctx, webDist: undefined });
  const id = (key: string) => a.failures.find((f) => f.testCaseKey === key)!.id;
  const freeze = () => request(app).post(`/api/assessments/${a.id}/freeze`);
  /** Completes every review of rc.4. */
  const reviewAll = async () => {
    await request(app).put(`/api/assessments/${a.id}/failures/${id('SHOP-T120')}/manual-verification`).send({ verified: true }).expect(200);
    await request(app).put(`/api/assessments/${a.id}/defects/SHOP-1192/waiver-decision`).send({ declined: true }).expect(200);
  };
  return { ctx, a, app, id, freeze, reviewAll };
}

describe('"Freeze report"', () => {
  it('is refused while reviews are pending', async () => {
    const { a, freeze, ctx } = await setup();
    expect(a.failures.filter((f) => reviewState(f) === 'PENDING')).toHaveLength(2);
    expect((await freeze().expect(409)).body.error).toBe('2 reviews are still pending: complete them before freezing the report');
    expect(ctx.store.getAssessment(a.id)!.frozen).toBeFalsy();
  });

  it('freezes the report once every review is done, and only once', async () => {
    const { a, freeze, reviewAll, ctx } = await setup();
    await reviewAll();
    const frozen = (await freeze().expect(200)).body.assessment as Assessment;
    expect(frozen.id).toBe(a.id);
    expect(Date.parse(frozen.frozen!.frozenAt)).not.toBeNaN();
    expect(ctx.store.getAssessment(a.id)!.frozen).toEqual(frozen.frozen);
    expect((await freeze().expect(409)).body.error).toMatch(/report is frozen/);
  });

  it('refuses every change to a frozen report, without calling Jira', async () => {
    const { a, app, id, freeze, reviewAll, ctx } = await setup();
    await reviewAll();
    await freeze().expect(200);
    const before = JSON.stringify(ctx.store.getAssessment(a.id));
    const jira = ctx.adapters.defects;
    const calls = (['createIssue', 'addComment', 'reopenIssue'] as const).filter((m) => jira[m]).map((m) => vi.spyOn(jira, m));
    expect(calls).toHaveLength(3);
    const base = `/api/assessments/${a.id}`;
    const draft = { project: 'SHOP', issueType: 'Bug', summary: 'Summary text', description: 'Description text', priority: null, labels: [], components: [], affectsVersions: [] };

    const refused = [
      request(app).put(`${base}/failures/${id('SHOP-T120')}/manual-verification`).send({ verified: false }),
      request(app).put(`${base}/defects/SHOP-1192/waiver-decision`).send({ declined: false }),
      request(app).post(`${base}/failures/${id('SHOP-T301')}/jira-comment`).send({ text: 'Seen again in this release.' }),
      request(app).post(`${base}/failures/${id('SHOP-T301')}/bug`).send({ draft }),
      request(app).post(`${base}/failures/${id('SHOP-T301')}/reopen`).send({}),
      request(app).post(`${base}/failures/${id('SHOP-T301')}/ai-review`).send({}),
      request(app).post(`${base}/script-fixes/ticket`).send({ draft }),
      request(app).post('/api/waivers').send({ jiraKey: 'SHOP-1192', release: a.execution.release, approvedBy: 'Jane Doe', approverRole: 'VP Product', justification: 'Accepted for this release', expiresAt: '2099-01-01T00:00:00Z', assessmentId: a.id }),
    ];
    for (const res of await Promise.all(refused)) {
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('This report is frozen: its reviews are final and it can no longer be changed');
    }
    for (const spy of calls) expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify(ctx.store.getAssessment(a.id))).toBe(before);

    // Reading and downloading still work.
    await request(app).get(base).expect(200);
    await request(app).get(`${base}/report.html`).expect(200);
    await request(app).get(`${base}/script-fixes`).expect(200);
  });

  it('cannot be rewritten through the store either', async () => {
    const { a, freeze, reviewAll, ctx } = await setup();
    await reviewAll();
    await freeze().expect(200);
    await expect(ctx.service.reevaluate(a.id)).rejects.toBeInstanceOf(ReportFrozenError);
  });

  it('a re-run of the execution makes a new report that is not frozen', async () => {
    const { a, freeze, reviewAll, ctx } = await setup();
    await reviewAll();
    await freeze().expect(200);
    const rerun = await ctx.service.assess(EXEC);
    expect(rerun.id).not.toBe(a.id);
    expect(rerun.frozen).toBeFalsy();
  });

  it('the PDF report says it is final', async () => {
    const { a, freeze, reviewAll, ctx } = await setup();
    expect(renderReportHtml(a)).not.toContain('Final: frozen');
    await reviewAll();
    await freeze().expect(200);
    expect(renderReportHtml(ctx.store.getAssessment(a.id)!)).toContain('Final: frozen');
  });
});
