import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import { createApp } from '../src/app';
import { testContext } from './helpers';

const EXEC = 'exec-2.14.0-rc.3';
// SHOP-T301 is linked to the open Minor defect SHOP-1192 (no waiver); SHOP-T205 to SHOP-1180, waived in the demo data.

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess(EXEC);
  const app = createApp({ ...ctx, webDist: undefined });
  const decide = (x: Assessment, key: string, declined: boolean) =>
    request(app).put(`/api/assessments/${x.id}/defects/${encodeURIComponent(key)}/waiver-decision`).send({ declined });
  const failure = (x: Assessment, key: string) => x.failures.find((f) => f.testCaseKey === key)!;
  const failed = (x: Assessment) => x.decision.criteria.filter((c) => !c.passed).map((c) => c.ruleId);
  return { ctx, a, app, decide, failure, failed };
}

describe('"Record waiver: Yes / No" for an open Jira defect', () => {
  it('No: the defect must be fixed, the release is NO-GO (REL-012); it no longer waits for a waiver (REL-006)', async () => {
    const { ctx, a, decide, failure, failed } = await setup();
    expect(failed(a)).toContain('REL-006');
    expect(a.decision.criteria.find((c) => c.ruleId === 'REL-006')!.evidence.join()).toContain('SHOP-1192');
    const rerun = vi.spyOn(ctx.adapters.revalidation, 'runTestCase');

    const updated = (await decide(a, 'SHOP-1192', true).expect(200)).body.assessment as Assessment;

    expect(rerun).not.toHaveBeenCalled();
    expect(updated.id).toBe(a.id);
    expect(failure(updated, 'SHOP-T301').waiverDeclined?.declinedAt).toBeTruthy();
    expect(failure(updated, 'SHOP-T301').releaseImpact).toBe('BLOCKING');
    expect(failed(updated)).toContain('REL-012');
    expect(updated.decision.decision).toBe('NO_GO');
    expect(updated.decision.blockers.join('\n')).toContain('Waiver declined: open defect must be fixed before release');
    expect(updated.decision.criteria.find((c) => c.ruleId === 'REL-006')!.evidence.join()).not.toContain('SHOP-1192');
    expect(updated.defects.find((d) => d.issue.key === 'SHOP-1192')!.waiverDeclined).toBe(true);
  });

  it('Yes clears the decline, and a recorded waiver replaces it', async () => {
    const { a, app, decide, failure, failed } = await setup();
    await decide(a, 'SHOP-1192', true).expect(200);
    const cleared = (await decide(a, 'SHOP-1192', false).expect(200)).body.assessment as Assessment;
    expect(failure(cleared, 'SHOP-T301').waiverDeclined).toBeNull();
    expect(failed(cleared)).not.toContain('REL-012');

    await decide(a, 'SHOP-1192', true).expect(200);
    const res = await request(app)
      .post('/api/waivers')
      .send({ jiraKey: 'SHOP-1192', release: a.execution.release, approvedBy: 'Jane Doe', approverRole: 'VP Product', justification: 'Minor promo issue, accepted', expiresAt: '2099-01-01T23:59:59Z', assessmentId: a.id })
      .expect(201);
    const waived = res.body.assessment as Assessment;
    expect(failure(waived, 'SHOP-T301').waiver).toBeTruthy();
    expect(failure(waived, 'SHOP-T301').waiverDeclined).toBeNull();
    expect(failed(waived)).not.toContain('REL-012');
  });

  it('keeps the decision when the assessment is re-run', async () => {
    const { ctx, a, decide, failure } = await setup();
    await decide(a, 'SHOP-1192', true).expect(200);
    const rerun = await ctx.service.assess(EXEC);
    expect(rerun.id).not.toBe(a.id);
    expect(failure(rerun, 'SHOP-T301').waiverDeclined).toBeTruthy();
    expect(rerun.decision.criteria.find((c) => c.ruleId === 'REL-012')!.passed).toBe(false);
  });

  it('refuses No for a defect that is already waived, and unknown defects', async () => {
    const { a, decide } = await setup();
    expect((await decide(a, 'SHOP-1180', true).expect(409)).body.error).toMatch(/already has an approved business waiver/);
    await decide(a, 'NOPE-1', true).expect(404);
  });
});
