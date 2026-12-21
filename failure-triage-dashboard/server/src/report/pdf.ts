import { createRequire } from 'module';
import { APP_NAME } from '../../../contracts/domain';

export class PdfUnavailableError extends Error {}

type Chromium = {
  launch(opts: { headless: boolean; channel?: string }): Promise<{
    newPage(): Promise<{
      setContent(html: string, opts: { waitUntil: 'load' }): Promise<void>;
      pdf(opts: Record<string, unknown>): Promise<Buffer>;
    }>;
    close(): Promise<void>;
  }>;
};

/** Chromium from playwright-core, which @playwright/mcp (the re-validation engine) already installs with its browser. */
function chromium(): Chromium {
  try {
    const fromMcp = createRequire(require.resolve('@playwright/mcp/package.json'));
    return (fromMcp('playwright-core') as { chromium: Chromium }).chromium;
  } catch (err) {
    throw new PdfUnavailableError(`PDF export needs playwright-core (installed with @playwright/mcp): ${(err as Error).message}`);
  }
}

const footer = `<div style="width:100%;font:8px Segoe UI,Arial,sans-serif;color:#64748b;padding:0 12mm;display:flex;justify-content:space-between">
  <span>${APP_NAME.replace(/&/g, '&amp;')} · <span class="title"></span></span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;

/** Renders print-ready HTML to an A4 PDF with page numbers. */
export async function htmlToPdf(html: string): Promise<Buffer> {
  let browser: Awaited<ReturnType<Chromium["launch"]>> | undefined;
  const engine = chromium();
  // Playwright's own Chromium (headless shell, then full build), else the installed Chrome or Edge (what Playwright MCP uses by default).
  let lastError: unknown;
  for (const channel of [undefined, 'chromium', 'chrome', 'msedge']) {
    try {
      browser = await engine.launch({ headless: true, ...(channel ? { channel } : {}) });
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!browser) {
    throw new PdfUnavailableError(
      `Could not start a browser for the PDF export (${(lastError as Error).message.split('\n')[0]}). Install Google Chrome, or run: npx playwright install chromium`,
    );
  }
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    return Buffer.from(
      await page.pdf({
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: footer,
      }),
    );
  } finally {
    await browser.close();
  }
}
