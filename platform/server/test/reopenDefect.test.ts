import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { canReopenDefect, needsBugReport, type JiraIssue } from '../../contracts/domain';
import type { FileDefectAdapter } from '../../../integrations/project-management/jira/fileJira';
import { createApp } from '../src/app';
import { matchClosedDefect } from '../src/pipeline/jiraCorrelation';
import { renderReportHtml } from '../src/report/reportHtml';
import { testContext } from './helpers';

const EXEC = 'exec-2.14.0-rc.3';

async function setup() {
  const ctx = testContext();
  const a = await ctx.service.assess(EXEC);
  const app = createApp({ ...ctx, webDist: undefined });
  const failure = (key: string) => a.failures.find((f) => f.testCaseKey === key)!;
  const url = (key: string) => `/api/assessments/${a.id}/failures/${encodeURIComponent(failure(key).id)}/reopen`;
  return { ctx, a, app, failure, url };
}

describe('reopen a closed Jira bug that is back', () => {
  it('finds the closed bug a reproduced new failure matches, and offers both options', async () => {
    const { a, failure } = await setup();
    const f = failure('SHOP-T405');
    expect(needsBugReport(f)).toBe(true);
    expect(f.closedDefect).toMatchObject({ issue: { key: 'SHOP-1120', statusCategory: 'Done' }, method: 'TEST_CASE_LINK' });
    expect(a.failures.filter(canReopenDefect).map((x) => x.testCaseKey)).toEqual(['SHOP-T405']);
    // Still a bug to report (NO-GO on REL-010) until it is reopened or reported; the evidence names both options.
    const rel010 = a.decision.criteria.find((c) => c.ruleId === 'REL-010')!;
    expect(rel010.passed).toBe(false);
    expect(rel010.evidence.join('\n')).toMatch(/matches closed bug SHOP-1120: reopen it or report a new bug in Jira/);
    expect(renderReportHtml(a)).toMatch(/Matches closed<\/span> <a href="[^"]+SHOP-1120">SHOP-1120<\/a>/);
  });

  it('does not offer to reopen when no closed bug matches', async () => {
    const { failure, app, url } = await setup();
    expect(failure('SHOP-T215').closedDefect ?? null).toBeNull();
    const res = await request(app).get(url('SHOP-T215')).expect(409);
    expect(res.body.error).toMatch(/No closed Jira bug matches/);
  });

  it('prefills a comment naming the release and the Playwright MCP reproduction', async () => {
    const { app, url } = await setup();
    const res = await request(app).get(url('SHOP-T405')).expect(200);
    expect(res.body.match.issue.key).toBe('SHOP-1120');
    expect(res.body.comment).toMatch(/re-occurred in release 2\.14\.0/);
    expect(res.body.comment).toMatch(/Playwright MCP reproduced it/);
    expect(res.body.supported).toBe(true);
  });

  it('reopens the bug, adds the comment, links the failure and re-applies the policy', async () => {
    const { ctx, a, app, url } = await setup();
    const res = await request(app).post(url('SHOP-T405')).send({ comment: 'Back again in 2.14.0.' }).expect(200);
    expect(res.body.reopened).toMatchObject({ key: 'SHOP-1120', action: 'REOPENED' });
    expect(res.body.issue).toMatchObject({ status: 'Reopened', statusCategory: 'To Do' });

    const stored = ctx.store.getAssessment(a.id)!;
    const f = stored.failures.find((x) => x.testCaseKey === 'SHOP-T405')!;
    expect(f.category).toBe('KNOWN_OPEN_DEFECT');
    expect(f.jira?.issue).toMatchObject({ key: 'SHOP-1120', statusCategory: 'To Do' });
    expect(f.jira?.reasons[0]).toBe('Reopened from the dashboard (was Done)');
    expect(f.closedDefect).toBeNull();
    expect(needsBugReport(f)).toBe(false);
    expect(f.jiraComments?.map((c) => c.text)).toEqual(['Back again in 2.14.0.']);
    expect((ctx.adapters.defects as FileDefectAdapter).comments).toContainEqual(expect.objectContaining({ issueKey: 'SHOP-1120', text: 'Back again in 2.14.0.' }));
    expect(stored.decision.criteria.find((c) => c.ruleId === 'REL-010')!.passed).toBe(true);
    expect(stored.defects.map((d) => d.issue.key)).toContain('SHOP-1120');

    // Only once.
    const again = await request(app).post(url('SHOP-T405')).send({}).expect(409);
    expect(again.body.error).toMatch(/Already reopened as SHOP-1120/);
  });

  it('a later run links the failure to the reopened (now open) bug', async () => {
    const { ctx, app, url } = await setup();
    await request(app).post(url('SHOP-T405')).send({ comment: '' }).expect(200);
    const next = await ctx.service.assess(EXEC);
    const f = next.failures.find((x) => x.testCaseKey === 'SHOP-T405')!;
    expect(f.category).toBe('KNOWN_OPEN_DEFECT');
    expect(f.jira?.issue.key).toBe('SHOP-1120');
  });

  it('prefers the closed bug an earlier run of the same failure was linked to', () => {
    const bug = (key: string, resolutionDate: string, extra: Partial<JiraIssue> = {}) =>
      ({ key, summary: 'x', description: '', status: 'Done', statusCategory: 'Done', resolutionDate, updated: resolutionDate, linkedTestCases: [], components: [], affectsVersions: [], fixVersions: [], ...extra }) as unknown as JiraIssue;
    const input = { testCaseKey: 'SHOP-T1', testName: 'Some test', component: 'Cart', release: '2.14.0', errorMessage: 'boom', testCase: null };
    const m = matchClosedDefect(input, [], [bug('SHOP-1', '2026-01-01T00:00:00Z'), bug('SHOP-2', '2026-03-01T00:00:00Z')], [bug('SHOP-3', '2026-04-01T00:00:00Z', { linkedTestCases: ['SHOP-T1'] })], '2.13.0');
    expect(m).toMatchObject({ issue: { key: 'SHOP-2' }, method: 'HISTORICAL_LINK' });
    expect(m!.reasons[0]).toBe('Same failure was linked to SHOP-2 in release 2.13.0; the bug is now Done');
    expect(matchClosedDefect(input, [], [], [bug('SHOP-3', '2026-04-01T00:00:00Z', { linkedTestCases: ['SHOP-T1'] })])).toMatchObject({ issue: { key: 'SHOP-3' }, method: 'TEST_CASE_LINK' });
    expect(matchClosedDefect(input, [], [], [bug('SHOP-4', '2026-04-01T00:00:00Z', { statusCategory: 'To Do' } as never)])).toBeNull();
  });

  it('reports a new bug instead, which still works when a closed bug matches', async () => {
    const { a, app, failure } = await setup();
    const base = `/api/assessments/${a.id}/failures/${encodeURIComponent(failure('SHOP-T405').id)}`;
    const draft = (await request(app).get(`${base}/bug-draft`).expect(200)).body.draft;
    const res = await request(app).post(`${base}/bug`).send({ draft, attachEvidence: false }).expect(201);
    expect(res.body.reported.key).not.toBe('SHOP-1120');
    const reopen = await request(app).get(`${base}/reopen`).expect(409);
    expect(reopen.body.error).toMatch(/Already reported/);
  });
});
