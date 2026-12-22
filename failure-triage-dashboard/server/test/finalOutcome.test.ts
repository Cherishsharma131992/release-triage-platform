import { describe, expect, it } from 'vitest';
import { donutSegments, finalOutcome } from '../../contracts/finalOutcome';
import { isManuallyVerified, passedInPlaywrightMcp } from '../../contracts/domain';
import { reviewState } from '../../contracts/review';
import { renderReportHtml } from '../src/report/reportHtml';
import { testContext } from './helpers';

const counts = (o: ReturnType<typeof finalOutcome>) => Object.fromEntries(o.slices.map((s) => [s.key, s.count]));

describe('final outcome pie', () => {
  it('counts every test case once: automation, Playwright MCP, manual verification, waiver, pending', async () => {
    const a = await testContext().service.assess('exec-2.14.0-rc.3');
    const o = finalOutcome(a);
    const c = counts(o);
    expect(o.total).toBe(a.health.total);
    expect(c.automation).toBe(a.health.passed);
    expect(c.playwrightMcp).toBe(a.failures.filter(passedInPlaywrightMcp).length);
    expect(c.automation + c.playwrightMcp + c.manuallyVerified + c.waived + c.reviewed + c.pending + (c.skipped ?? 0)).toBe(a.health.total);
    expect(c.pending).toBeGreaterThan(0);
  });

  it('counts the same failures as pending as the Review pending filter of the Failures table', async () => {
    const a = await testContext().service.assess('exec-2.14.0-rc.3');
    const pending = finalOutcome(a).slices.find((s) => s.key === 'pending')!;
    expect(pending.count).toBe(a.failures.filter((f) => reviewState(f) === 'PENDING').length);
  });

  it('moves a failure from "pending review" to "reviewed, still failing" when its waiver is declined or its Jira defect gets a comment', async () => {
    const a = await testContext().service.assess('exec-2.14.0-rc.3');
    const before = counts(finalOutcome(a));
    const open = a.failures.filter((f) => f.jira && f.jira.issue.statusCategory !== 'Done' && !f.waiver && reviewState(f) === 'PENDING');
    expect(open.length).toBeGreaterThanOrEqual(2);
    open[0].waiverDeclined = { declinedAt: '2026-12-22T00:00:00Z' };
    open[1].jiraComments = [{ id: 'c1', author: 'QA', body: 'Re-occurred in this release', createdAt: '2026-12-22T00:00:00Z' }] as never;
    const after = finalOutcome(a);
    const c = counts(after);
    expect(c.pending).toBe(before.pending - 2);
    expect(c.reviewed).toBe(before.reviewed + 2);
    expect(after.slices.find((s) => s.key === 'reviewed')!.ids).toEqual(expect.arrayContaining([open[0].testCaseKey, open[1].testCaseKey]));
    expect(after.total).toBe(a.health.total);
  });

  it('moves failures out of "pending review" when they are waived or manually verified', async () => {
    const a = await testContext().service.assess('exec-2.14.0-rc.3');
    const before = counts(finalOutcome(a));
    const withJira = a.failures.find((f) => f.jira && !f.waiver && !passedInPlaywrightMcp(f))!;
    withJira.waiver = { approvedBy: 'Release Manager', approverRole: 'RM', expiresAt: '2099-01-01T00:00:00Z' } as never;
    const verifiable = a.failures.find((f) => f.category === 'NEW_NO_JIRA' && !passedInPlaywrightMcp(f) && f.validation.status !== 'REPRODUCED');
    if (verifiable) verifiable.manualVerification = { verifiedBy: 'QA', verifiedAt: '2026-12-16T00:00:00Z' } as never;
    const after = finalOutcome(a);
    const c = counts(after);
    const manual = verifiable && isManuallyVerified(verifiable) ? 1 : 0;
    expect(c.waived).toBe(before.waived + 1);
    expect(c.manuallyVerified).toBe(before.manuallyVerified + manual);
    expect(c.pending).toBe(before.pending - 1 - manual);
    expect(after.slices.find((s) => s.key === 'waived')!.ids).toContain(withJira.testCaseKey);
  });

  it('draws one full ring when every test passed', () => {
    const o = finalOutcome({ health: { total: 5, passed: 5, failed: 0, broken: 0, skipped: 0, executed: 5, passRate: 100 }, failures: [] });
    const segs = donutSegments(o);
    expect(segs).toHaveLength(1);
    expect(segs[0].dashArray).toBe('100.000 0.000');
  });

  it('is in the PDF report header with a counted legend', async () => {
    const a = await testContext().service.assess('exec-2.14.0-rc.3');
    const html = renderReportHtml(a);
    expect(html).toContain('data-testid="final-outcome-pie"');
    for (const s of finalOutcome(a).slices) expect(html).toContain(s.label);
    expect(html.indexOf('final-outcome-pie')).toBeLessThan(html.indexOf('<h2>Release decision</h2>'));
  });
});
