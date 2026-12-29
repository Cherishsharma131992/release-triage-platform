import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { canManuallyVerify, type Assessment } from '../../contracts/domain';
import { createApp } from '../src/app';
import { testContext } from './helpers';

const EXEC = 'exec-2.14.0-rc.3';

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess(EXEC);
  const app = createApp({ ...ctx, webDist: undefined });
  const failure = (x: Assessment, key: string) => x.failures.find((f) => f.testCaseKey === key)!;
  const verify = (x: Assessment, key: string, verified = true) =>
    request(app).put(`/api/assessments/${x.id}/failures/${encodeURIComponent(failure(x, key).id)}/manual-verification`).send({ verified });
  const ruleIds = Object.fromEntries(ctx.policy().rules.map((r) => [r.check, r.id]));
  const rule = (x: Assessment, check: string) => x.decision.criteria.find((c) => c.ruleId === ruleIds[check])!;
  return { ctx, a, app, failure, verify, rule };
}

describe('manual verification of new failures (no Jira)', () => {
  it('makes the rules a verified failure was failing pass, without a re-run or a new assessment', async () => {
    const { ctx, a, failure, verify, rule } = await setup();
    // SHOP-T120: new, business-critical, inconclusive (all Playwright MCP attempts errored).
    expect(rule(a, 'critical-validation-complete').evidence.join()).toContain('SHOP-T120');
    expect(rule(a, 'sufficient-evidence').evidence.join()).toContain('SHOP-T120');
    expect(failure(a, 'SHOP-T120').releaseImpact).toBe('HIGH');
    const rerun = vi.spyOn(ctx.adapters.revalidation, 'runTestCase');
    const before = ctx.store.listAssessments().length;

    const res = await verify(a, 'SHOP-T120').expect(200);
    const updated = res.body.assessment as Assessment;

    expect(rerun).not.toHaveBeenCalled();
    expect(ctx.store.listAssessments()).toHaveLength(before);
    expect(updated.id).toBe(a.id);
    const f = failure(updated, 'SHOP-T120');
    expect(f.manualVerification?.verifiedAt).toBeTruthy();
    expect(f.releaseImpact).toBe('LOW');
    expect(f.riskContribution).toBe(0);
    expect(rule(updated, 'critical-validation-complete').evidence.join()).not.toContain('SHOP-T120');
    expect(rule(updated, 'sufficient-evidence').evidence.join()).not.toContain('SHOP-T120');
    expect(updated.decision.manuallyVerifiedCountedAsPassed).toBe(1);
    expect(updated.decision.passRate).toBeGreaterThan(a.decision.passRate!);
    expect(rule(updated, 'min-pass-rate').details).toContain('1 manually verified failure(s) counted as passed');
    expect(updated.decision.riskScore).toBeLessThan(a.decision.riskScore);
    // Saved, so the dashboard shows it after a reload.
    expect(failure(ctx.store.getAssessment(a.id)!, 'SHOP-T120').manualVerification).toBeTruthy();
  });

  it('can be undone', async () => {
    const { a, failure, verify, rule } = await setup();
    await verify(a, 'SHOP-T120').expect(200);
    const res = await verify(a, 'SHOP-T120', false).expect(200);
    const undone = res.body.assessment as Assessment;
    expect(failure(undone, 'SHOP-T120').manualVerification).toBeNull();
    expect(rule(undone, 'critical-validation-complete').evidence.join()).toContain('SHOP-T120');
    expect(undone.decision.passRate).toBe(a.decision.passRate);
    expect(undone.decision.manuallyVerifiedCountedAsPassed).toBe(0);
  });

  it('is not offered when Playwright MCP reproduced an application defect: the bug is reported instead', async () => {
    const { a, failure, verify, rule } = await setup();
    // SHOP-T405: new application defect reproduced by Playwright MCP ("Report bug in Jira").
    expect(canManuallyVerify(failure(a, 'SHOP-T405'))).toBe(false);
    const res = await verify(a, 'SHOP-T405').expect(409);
    expect(res.body.error).toMatch(/report the bug in Jira instead/);
    expect(rule(a, 'no-validated-high-impact-new-defects').evidence.join()).toContain('SHOP-T405');
  });

  it('is not offered for test cases that already passed in the Playwright MCP re-run', async () => {
    const { a, failure, verify } = await setup();
    // SHOP-T512 and SHOP-T702: new, no Jira, not reproduced on re-run (passed in Playwright MCP).
    for (const key of ['SHOP-T512', 'SHOP-T702']) {
      expect(failure(a, key).validation.status).toBe('NOT_REPRODUCED');
      expect(canManuallyVerify(failure(a, key))).toBe(false);
      const res = await verify(a, key).expect(409);
      expect(res.body.error).toMatch(/already passed in the Playwright MCP re-run/);
    }
    expect(a.failures.filter(canManuallyVerify).map((f) => f.testCaseKey).sort()).toEqual(['SHOP-T120', 'SHOP-T215', 'SHOP-T610', 'SHOP-T803']);
  });

  it('turns rc.3 into GO once new failures are verified, the reproduced bug is reported and Jira defects are waived', async () => {
    const { ctx, a, app, failure, verify } = await setup();
    let latest = a;
    for (const f of a.failures.filter(canManuallyVerify)) latest = (await verify(latest, f.testCaseKey!).expect(200)).body.assessment;
    // SHOP-T405 is reported in Jira from the dashboard; it then needs a waiver like the other defects.
    const url = `/api/assessments/${a.id}/failures/${encodeURIComponent(failure(a, 'SHOP-T405').id)}`;
    const { draft } = (await request(app).get(`${url}/bug-draft`).expect(200)).body;
    await request(app).post(`${url}/bug`).send({ draft, attachEvidence: false }).expect(201);
    expect(ctx.store.getAssessment(a.id)!.decision.decision).not.toBe('GO'); // known open defects still need waivers
    for (const d of ctx.store.getAssessment(a.id)!.defects) {
      await request(app).post('/api/waivers').send({
        jiraKey: d.issue.key, release: a.execution.release, approvedBy: 'qa lead', approverRole: 'VP', assessmentId: a.id,
        justification: 'Accepted for this release by the business', expiresAt: new Date(Date.now() + 864e5).toISOString(),
      }).expect(201);
    }
    const final = ctx.store.getAssessment(a.id)!;
    expect(final.decision.passRate).toBe(100);
    expect(final.decision.decision).toBe('GO');
  });

  it('is refused for failures that are not new without Jira', async () => {
    const { a, verify } = await setup();
    const res = await verify(a, 'SHOP-T402').expect(409);
    expect(res.body.error).toMatch(/Only new failures without a Jira defect/);
  });

  it('keeps the verification when the same execution is assessed again', async () => {
    const { ctx, a, failure, verify } = await setup();
    await verify(a, 'SHOP-T120').expect(200);
    const again = await ctx.service.assess(EXEC);
    expect(again.id).not.toBe(a.id);
    expect(failure(again, 'SHOP-T120').manualVerification).toBeTruthy();
    expect(again.decision.manuallyVerifiedCountedAsPassed).toBe(1);
  });
});
