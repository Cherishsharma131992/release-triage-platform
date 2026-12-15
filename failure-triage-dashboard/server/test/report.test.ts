import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { htmlToPdf, PdfUnavailableError } from '../src/report/pdf';
import { renderReportHtml, reportFileName } from '../src/report/reportHtml';
import { testContext } from './helpers';

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function setup(renderPdf?: (html: string) => Promise<Buffer>) {
  const ctx = testContext();
  const a = await ctx.service.assess('exec-2.14.0-rc.3');
  return { a, app: createApp({ ...ctx, webDist: undefined, renderPdf }) };
}

describe('PDF report', () => {
  it('covers the decision, health before/after MCP, criteria, failures and audit', async () => {
    const { a } = await setup();
    const html = renderReportHtml(a);
    expect(html).toContain('NO-GO');
    expect(html).toContain(`Release ${a.execution.release} · build ${a.execution.build}`);
    expect(html).toContain('Automation run (before Playwright MCP)');
    expect(html).toContain('After Playwright MCP re-runs');
    for (const c of a.decision.criteria) expect(html).toContain(c.ruleId);
    for (const f of a.failures) expect(html).toContain(f.testCaseKey!);
    expect(html).toContain('SHOP-1301');
    expect(html).toContain(a.audit.policy.hash);
    expect(reportFileName(a)).toBe('release-2.14.0-build-2.14.0-rc.3-NO-GO.pdf');
    expect(html).not.toContain('Manually verified test cases');
  });

  it('lists the manually verified test cases and their count in the decision explanation', async () => {
    const { a } = await setup();
    for (const key of ['SHOP-T120', 'SHOP-T215']) a.failures.find((f) => f.testCaseKey === key)!.manualVerification = { verifiedAt: '2026-12-15T10:00:00Z' };
    // SHOP-T512 passed in Playwright MCP: a stale mark there is not a manual verification.
    a.failures.find((f) => f.testCaseKey === 'SHOP-T512')!.manualVerification = { verifiedAt: '2026-12-15T10:00:00Z' };
    const html = renderReportHtml(a);
    const explanation = html.slice(html.indexOf('<h3>Decision explanation</h3>'), html.indexOf('<h2>Release health</h2>'));
    expect(explanation).toContain('Manually verified test cases (2): SHOP-T120, SHOP-T215.');
  });

  it('lists known open defects, not-approved and executed test cases in the Playwright MCP validation table', async () => {
    const { a } = await setup();
    const f = a.failures.find((x) => x.testCaseKey === 'SHOP-T512')!;
    f.validation = { eligible: false, status: 'NOT_ELIGIBLE', attempts: [], summary: 'Test case SHOP-T512 is not approved for automated Playwright MCP re-execution.' };
    const html = renderReportHtml(a);
    const row = (label: string) => new RegExp(`<th>${label}</th><td>(.*?)</td>`).exec(html)?.[1] ?? '';
    expect(row('Test case IDs of known open defects')).toMatch(/<b>3<\/b>.*SHOP-T205, SHOP-T301, SHOP-T402/);
    expect(row('Test case IDs and count of not approved for Playwright revalidation')).toMatch(/<b>1<\/b>.*SHOP-T512/);
    expect(row('Test case IDs and count of executed scenarios in Playwright MCP')).toMatch(/<b>6<\/b>/);
    expect(row('Test case IDs and count of executed scenarios in Playwright MCP')).not.toContain('SHOP-T512');
    // SHOP-T405: application defect reproduced by Playwright MCP ("Report bug in Jira"): a verified bug, not human validation.
    expect(row('Bug verified by Playwright MCP')).toMatch(/<b>1<\/b>.*SHOP-T405/);
    expect(row('Still failing, need human validation')).not.toContain('SHOP-T405');
    const executed = Number(/<b>(\d+)<\/b>/.exec(row('Test case IDs and count of executed scenarios in Playwright MCP'))![1]);
    const count = (label: string) => Number(/<b>(\d+)<\/b>/.exec(row(label))![1]);
    expect(count('Passed on Playwright MCP re-run') + count('Bug verified by Playwright MCP') + count('Still failing, need human validation')).toBe(executed);
  });

  it('counts "new with Jira" failures of older assessments as known open defects', async () => {
    const { a } = await setup();
    const known = a.categoryCounts.knownOpenDefects;
    const f = a.failures.find((x) => x.category === 'KNOWN_OPEN_DEFECT')!;
    f.category = 'NEW_WITH_JIRA';
    a.categoryCounts = { ...a.categoryCounts, knownOpenDefects: known - 1, newWithJira: 1 };
    const html = renderReportHtml(a);
    expect(html).toContain(`<tr><th>Known open Jira defects</th><td>${known}</td></tr>`);
    expect(html).not.toMatch(/New with jira|New, with Jira/);
  });

  it('escapes text from test results', async () => {
    const { a } = await setup();
    a.failures[0].testName = '<script>alert(1)</script>';
    expect(renderReportHtml(a)).not.toContain('<script>alert(1)</script>');
  });

  it('serves the PDF as a download', async () => {
    let rendered = '';
    const { a, app } = await setup(async (html) => {
      rendered = html;
      return Buffer.from('%PDF-1.7 fake');
    });
    const res = await request(app).get(`/api/assessments/${a.id}/report.pdf`).buffer(true).parse(binary).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="release-2.14.0-build-2.14.0-rc.3-NO-GO.pdf"');
    expect((res.body as Buffer).toString()).toBe('%PDF-1.7 fake');
    expect(rendered).toContain('Mandatory release criteria');
    await request(app).get('/api/assessments/nope/report.pdf').expect(404);
  });

  it('explains when the PDF renderer is unavailable', async () => {
    const { a, app } = await setup(async () => {
      throw new PdfUnavailableError('Could not start Chromium for the PDF export. Install it with: npx playwright install chromium');
    });
    const res = await request(app).get(`/api/assessments/${a.id}/report.pdf`).expect(503);
    expect(res.body.error).toMatch(/Install Google Chrome|npx playwright install chromium/);
  });

  it('renders a real PDF with headless Chromium', async () => {
    const { a } = await setup();
    let pdf: Buffer;
    try {
      pdf = await htmlToPdf(renderReportHtml(a));
    } catch (err) {
      if (err instanceof PdfUnavailableError) return console.warn(`skipped: ${err.message}`);
      throw err;
    }
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(10_000);
  }, 60_000);
});
