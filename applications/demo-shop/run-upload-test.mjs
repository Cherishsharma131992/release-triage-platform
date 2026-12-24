// Upload-only dashboard: starts a dashboard whose only input is "Upload Allure results"
// (no demo data, no CI results folder), plus the demo shop that Playwright MCP re-runs failures against.
// Reports are kept between launches (Assessment dropdown, pass rate trend); FRESH=1 starts from an empty database.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const demoDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(demoDir, '..', '..');
const platformEntry = path.join(root, 'failure-triage-dashboard', 'server', 'dist', 'failure-triage-dashboard', 'server', 'src', 'index.js');
const envFile = process.env.ENV_FILE ?? path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;

const dataDir = path.join(demoDir, '.upload-test');
// vat: the no-go sample's failures reproduce on MCP re-runs; search: the hold sample's known defect.
const bugs = env.BUGS ?? 'vat,search';
const headed = !/^(0|false|no)$/i.test(env.HEADED ?? '');
const shopPort = Number(env.SHOP_PORT ?? 4100);
const shopUrl = `http://127.0.0.1:${shopPort}`;
const port = Number(env.PORT ?? 4000);
const platformUrl = `http://localhost:${port}`;
const children = [];

const log = (msg) => console.log(`\n[upload-test] ${msg}`);
const start = (cmd, args, opts) => {
  const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
  children.push(child);
  return child;
};
async function isUp(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}
async function waitFor(url, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await isUp(url)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} did not come up within ${timeoutMs / 1000}s`);
}
function bundledChromium() {
  try {
    const exe = createRequire(path.join(demoDir, 'package.json'))('@playwright/test').chromium.executablePath();
    if (fs.existsSync(exe)) return exe;
  } catch {}
  return '';
}
function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' });
  child.on('error', () => log(`Open ${url} in your browser.`));
  child.unref();
}
function shutdown(code = 0) {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  if (!fs.existsSync(platformEntry)) throw new Error('Run `npm run build` first (run-upload-test.cmd does this for you).');
  if (await isUp(`${platformUrl}/api/health`)) {
    throw new Error(`Another dashboard is already running on ${platformUrl}. Close it (Ctrl+C in its window) and start again, ` +
      'so this one can start.');
  }

  // Earlier reports are kept, so the Assessment dropdown and the pass rate trend include them.
  // FRESH=1 (or clean-dashboard-data.bat) starts empty; this folder only holds this launcher's database and uploads.
  const fresh = /^(1|true|yes)$/i.test(env.FRESH ?? '');
  if (fresh) fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  // The application under test, which Playwright MCP re-runs uploaded failures against.
  if (await isUp(`${shopUrl}/health`)) {
    const running = await fetch(`${shopUrl}/api/build`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    log(`Demo shop already running on ${shopUrl} (bugs: ${running?.bugs?.join(', ') || 'none'}) — Playwright MCP re-runs use it.`);
  } else {
    log(`Starting the demo shop on ${shopUrl} (bugs: ${bugs || 'none'}) for Playwright MCP re-runs`);
    start(process.execPath, [path.join(demoDir, 'app', 'server.mjs')], { env: { ...env, SHOP_PORT: String(shopPort), BUGS: bugs } });
    await waitFor(`${shopUrl}/health`);
  }

  log(`Starting the dashboard on ${platformUrl} (${fresh ? "empty" : "earlier reports kept"}; uploads only; test cases: ${env.TCM_ADAPTER ?? 'mock'}, defects: ${env.DEFECTS_ADAPTER ?? 'mock'})`);
  start(process.execPath, [platformEntry], {
    cwd: root,
    env: {
      ...env,
      PORT: String(port),
      RESULTS_ADAPTER: 'uploads',
      SEED_DEMO_DATA: 'false',
      DB_PATH: path.join(dataDir, 'triage.db'),
      UPLOADS_DIR: path.join(dataDir, 'uploads'),
      REVALIDATION_ADAPTER: 'live',
      PLAYWRIGHT_BASE_URL: shopUrl,
      PLAYWRIGHT_MCP_EXECUTABLE_PATH: env.PLAYWRIGHT_MCP_EXECUTABLE_PATH || env.DEMO_CHROME_PATH || bundledChromium(),
      PLAYWRIGHT_MCP_HEADLESS: headed ? 'false' : 'true',
      ...(headed ? { PLAYWRIGHT_MCP_STEP_DELAY_MS: env.PLAYWRIGHT_MCP_STEP_DELAY_MS ?? '600' } : {}),
    },
  });
  await waitFor(`${platformUrl}/api/health`, 60_000);

  if (!/^(0|false|no)$/i.test(env.OPEN_DASHBOARD ?? '')) openBrowser(platformUrl);
  log(`Dashboard ready: ${platformUrl} — click "Upload Allure results".`);
  console.log(`  Sample uploads: ${path.relative(root, path.join(demoDir, 'sample-allure-results'))}\\{go,no-go,hold}.zip`);
  console.log('  Press Ctrl+C to stop the dashboard and the demo shop.');
} catch (err) {
  console.error(`\n[upload-test] ${err.message}`);
  shutdown(1);
}
