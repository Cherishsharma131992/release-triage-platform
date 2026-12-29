import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import type { FileDefectAdapter } from '../../../integrations/project-management/jira/fileJira';
import { createApp } from '../src/app';
import { canCommentOnJira } from '../src/pipeline/jiraComment';
import { testContext } from './helpers';

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess('exec-2.14.0-rc.3');
  const app = createApp({ ...ctx, webDist: undefined });
  const failure = (key: string) => a.failures.find((f) => f.testCaseKey === key)!;
  const url = (key: string) => `/api/assessments/${a.id}/failures/${encodeURIComponent(failure(key).id)}/jira-comment`;
  return { ctx, a, app, failure, url };
}

describe('comment on a known open Jira defect', () => {
  it('is offered only for known open defects', async () => {
    const { a } = await setup();
    expect(a.failures.filter(canCommentOnJira).map((f) => f.testCaseKey).sort()).toEqual(['SHOP-T205', 'SHOP-T301', 'SHOP-T402']);
  });

  it('offers predefined comments naming the release, plus an own comment', async () => {
    const { a, app, failure, url } = await setup();
    const res = await request(app).get(url('SHOP-T402')).expect(200);
    expect(res.body.issueKey).toBe(failure('SHOP-T402').jira!.issue.key);
    const ids = res.body.templates.map((t: { id: string }) => t.id);
    expect(ids[0]).toBe('reoccurred');
    expect(ids.at(-1)).toBe('custom');
    const first = res.body.templates[0];
    expect(first.label).toBe(`Re-occurred in release ${a.execution.release}`);
    expect(first.text).toContain(`This defect re-occurred in release ${a.execution.release} (build ${a.execution.build}, ${a.execution.environment})`);
    expect(first.text).toContain('SHOP-T402');
    expect(res.body.templates.at(-1).text).toBe('');
    expect(res.body.comments).toEqual([]);
  });

  it('adds the comment in Jira and records it on the failure', async () => {
    const { ctx, a, app, failure, url } = await setup();
    const key = failure('SHOP-T402').jira!.issue.key;
    const text = 'This defect re-occurred in release 2.14.0, please check.';
    const res = await request(app).post(url('SHOP-T402')).send({ text }).expect(201);
    expect(res.body.comment).toMatchObject({ issueKey: key, text });
    expect(res.body.comment.url).toContain(`/browse/${key}?focusedCommentId=`);
    expect((ctx.adapters.defects as FileDefectAdapter).comments).toEqual([expect.objectContaining({ issueKey: key, text })]);

    const saved = ctx.store.getAssessment(a.id) as Assessment;
    expect(saved.failures.find((f) => f.testCaseKey === 'SHOP-T402')!.jiraComments).toHaveLength(1);
    expect(res.body.assessment.failures.find((f: { testCaseKey: string }) => f.testCaseKey === 'SHOP-T402').jiraComments).toHaveLength(1);
    // A second comment is allowed and listed.
    await request(app).post(url('SHOP-T402')).send({ text: 'Own comment: seen again on staging.' }).expect(201);
    expect((await request(app).get(url('SHOP-T402'))).body.comments).toHaveLength(2);
  });

  it('refuses failures that are not known open defects and too-short comments', async () => {
    const { app, url } = await setup();
    const refused = await request(app).post(url('SHOP-T405')).send({ text: 'This defect re-occurred.' }).expect(409);
    expect(refused.body.error).toMatch(/known open Jira defects/);
    const short = await request(app).post(url('SHOP-T402')).send({ text: '  ok ' }).expect(400);
    expect(short.body.error).toBe('Comment must be at least 5 characters');
  });

  it('explains when Jira is unavailable', async () => {
    const { ctx, app, url } = await setup();
    (ctx.adapters.defects as unknown as { available: boolean }).available = false;
    const res = await request(app).post(url('SHOP-T402')).send({ text: 'This defect re-occurred.' });
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.body.error).toMatch(/Jira unreachable/);
  });
});
