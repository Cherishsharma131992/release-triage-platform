import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import { createApp } from '../src/app';
import { testContext } from './helpers';

const app = () => createApp({ ...testContext(), webDist: undefined });
const future = new Date(Date.now() + 30 * 864e5).toISOString();
const waiver = { jiraKey: 'SCRUM-8', release: '1.0.0', approvedBy: 'cherish', approverRole: 'VP', justification: 'Fix ships in 1.0.1; VAT impact accepted', expiresAt: future };

describe('waivers', () => {
  it('records a valid waiver', async () => {
    const res = await request(app()).post('/api/waivers').send(waiver).expect(201);
    expect(res.body).toMatchObject({ jiraKey: 'SCRUM-8', approvedBy: 'cherish' });
  });

  it('re-applies the policy to the assessment without a new assessment or a Playwright MCP re-run', async () => {
    const ctx = testContext();
    const a = await ctx.service.assess('exec-2.14.0-rc.3');
    const target = a.defects.find((d) => !d.waiver && d.issue.statusCategory !== 'Done')!;
    expect(target).toBeDefined();
    const rerun = vi.spyOn(ctx.adapters.revalidation, 'runTestCase');
    const before = ctx.store.listAssessments().length;

    const res = await request(createApp({ ...ctx, webDist: undefined }))
      .post('/api/waivers')
      .send({ ...waiver, jiraKey: target.issue.key, release: a.execution.release, assessmentId: a.id })
      .expect(201);

    expect(rerun).not.toHaveBeenCalled();
    expect(ctx.store.listAssessments()).toHaveLength(before);
    expect(res.body.id).toMatch(/^WVR/);
    const updated = res.body.assessment as Assessment;
    expect(updated.id).toBe(a.id);
    expect(updated.defects.find((d) => d.issue.key === target.issue.key)!.waiver?.approvedBy).toBe('cherish');
    const outstandingIds = (d: Assessment['decision']) => d.outstandingGroups!.flatMap((g) => g.items.map((i) => i.id));
    expect(outstandingIds(a.decision)).toContain(target.issue.key);
    expect(outstandingIds(updated.decision)).not.toContain(target.issue.key);
    expect((ctx.store.getAssessment(a.id) as Assessment).defects.find((d) => d.issue.key === target.issue.key)!.waiver).not.toBeNull();
  });

  it('rejects an unknown assessment', async () => {
    await request(app()).post('/api/waivers').send({ ...waiver, assessmentId: 'asm_missing' }).expect(404);
  });

  it('explains a too-short justification instead of a bare "Validation failed"', async () => {
    const res = await request(app()).post('/api/waivers').send({ ...waiver, justification: '11' }).expect(400);
    expect(res.body.error).toMatch(/^Justification must be at least 10 characters/);
    expect(res.body.details).toHaveLength(1);
  });

  it('lists every problem when several fields are wrong', async () => {
    const res = await request(app()).post('/api/waivers').send({ ...waiver, approvedBy: ' ', justification: 'short', expiresAt: '2020-01-01T00:00:00Z' }).expect(400);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details).toEqual([
      'Approved by is required',
      expect.stringMatching(/^Justification must be at least 10 characters/),
      'Expiry date must be in the future',
    ]);
  });
});
