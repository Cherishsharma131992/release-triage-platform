import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Assessment } from '../../contracts/domain';
import { healthAfterRevalidation } from '../../contracts/health';
import { healthTrend, type HealthTrend } from '../../contracts/trend';
import { createApp } from '../src/app';
import { testContext } from './helpers';

describe('Release health trend', () => {
  it('lists the current report after the earlier reports of the same environment, oldest first', async () => {
    const ctx = testContext();
    const rc3 = await ctx.service.assess('exec-2.14.0-rc.3');
    const rc4 = await ctx.service.assess('exec-2.14.0-rc.4');
    const rc5 = await ctx.service.assess('exec-2.14.0-rc.5');
    const app = createApp({ ...ctx, webDist: undefined });

    const trend = (await request(app).get(`/api/assessments/${rc4.id}/trend`).expect(200)).body as HealthTrend;
    expect(trend.environment).toBe('staging');
    // rc.5 ran after rc.4: not part of rc.4's trend.
    expect(trend.points.map((p) => p.build)).toEqual([rc3.execution.build, rc4.execution.build]);
    expect(trend.points.map((p) => p.current)).toEqual([false, true]);
    const [p3, p4] = trend.points;
    expect(p3.passRate).toBe(rc3.health.passRate);
    expect(p3.passRateAfterMcp).toBe(healthAfterRevalidation(rc3).health.passRate);
    expect(p4.decision).toBe(rc4.decision.decision);
    expect(p4.failed).toBe(rc4.health.failed + rc4.health.broken);

    const latest = (await request(app).get(`/api/assessments/${rc5.id}/trend`).expect(200)).body as HealthTrend;
    expect(latest.points.map((p) => p.assessmentId)).toEqual([rc3.id, rc4.id, rc5.id]);
    await request(app).get('/api/assessments/nope/trend').expect(404);
  });

  it('keeps only the latest report of each execution, other environments out, and at most 10 points', async () => {
    const ctx = testContext();
    const first = await ctx.service.assess('exec-2.14.0-rc.3');
    const again = { ...first, id: 'A-again', createdAt: new Date(Date.parse(first.createdAt) + 1000).toISOString() } as Assessment;
    const prod = { ...first, id: 'A-prod', execution: { ...first.execution, executionId: 'x-prod', environment: 'production' } } as Assessment;
    const current = await ctx.service.assess('exec-2.14.0-rc.4');
    const t = healthTrend(current, [first, again, prod, current]);
    expect(t.points.map((p) => p.assessmentId)).toEqual(['A-again', current.id]);

    const many = Array.from({ length: 15 }, (_, i) => ({
      ...first,
      id: `A${i}`,
      execution: { ...first.execution, executionId: `x${i}`, finishedAt: new Date(Date.parse(first.execution.finishedAt) - (15 - i) * 3600_000).toISOString() },
    })) as Assessment[];
    const capped = healthTrend(current, [...many, current]);
    expect(capped.points).toHaveLength(10);
    expect(capped.points[0].assessmentId).toBe('A6');
    expect(capped.points.at(-1)!.current).toBe(true);
  });
});

describe('Pass rate trend in the PDF report', () => {
  it('shows the chart and figures of the current and earlier reports', async () => {
    const ctx = testContext();
    await ctx.service.assess('exec-2.14.0-rc.3');
    await ctx.service.assess('exec-2.14.0-rc.4');
    const rc5 = await ctx.service.assess('exec-2.14.0-rc.5');
    const app = createApp({ ...ctx, webDist: undefined });
    const html = (await request(app).get(`/api/assessments/${rc5.id}/report.html`).expect(200)).text;
    expect(html).toContain('data-testid="pdf-trend"');
    expect(html).toMatch(/Pass rate trend <span class="muted small">· staging · last 3 reports · ▲ [\d.]+ pts vs previous report/);
    expect(html).toContain('<svg class="trend-svg"');
    expect(html.match(/<tr class="trend-current">/g)).toHaveLength(1);
    expect(html).toContain('2.14.0-rc.3');
  });

  it('says when there is no earlier report, and leaves the block out without trend data', async () => {
    const ctx = testContext();
    const rc3 = await ctx.service.assess('exec-2.14.0-rc.3');
    const app = createApp({ ...ctx, webDist: undefined });
    expect((await request(app).get(`/api/assessments/${rc3.id}/report.html`).expect(200)).text).toContain('No earlier report for the staging environment yet');
    const { renderReportHtml } = await import('../src/report/reportHtml');
    expect(renderReportHtml(rc3)).not.toContain('Pass rate trend');
  });
});
