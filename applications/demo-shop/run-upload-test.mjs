// Upload-only dashboard: starts a dashboard whose only input is "Upload Allure results"
// (no demo data, no CI results folder), plus the demo shop that Playwright MCP re-runs failures against, once per
// environment: Develop on http://develop.shop.localhost:4101 and Staging on http://staging.shop.localhost:4102.
// Reports are kept between launches (Assessment dropdown, pass rate trend); FRESH=1 starts from an empty database.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENVIRONMENTS } from './app/environments.mjs';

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
// One shop per environment; SHOP_PORT_DEVELOP / SHOP_PORT_STAGING move them to other ports.
const shops = Object.values(ENVIRONMENTS).map((e) => {
  const port = Number(env[`SHOP_PORT_${e.name.toUpperCase()}`] ?? e.port);
  return { ...e, port, url: `http://${e.name}.shop.localhost:${port}`, local: `http://127.0.0.1:${port}` };
});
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

  // The application under test, once per environment: Playwright MCP re-runs an upload's failures on the environment chosen for it.
  for (const shop of shops) {
    if (await isUp(`${shop.local}/health`)) {
      const running = await fetch(`${shop.local}/api/build`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (running?.environment !== shop.name) {
        throw new Error(`Port ${shop.port} is already used by ${running?.environment ? `the ${running.environment} shop` : 'another program'}. ` +
          `Close it, or set SHOP_PORT_${shop.name.toUpperCase()} to a free port.`);
      }
      log(`${shop.label} demo shop already running on ${shop.url} (bugs: ${running.bugs?.join(', ') || 'none'})`);
    } else {
      log(`Starting the ${shop.label} demo shop on ${shop.url} (bugs: ${bugs || 'none'})`);
      start(process.execPath, [path.join(demoDir, 'app', 'server.mjs'), `--env=${shop.name}`], { env: { ...env, SHOP_PORT: String(shop.port), BUGS: bugs } });
      await waitFor(`${shop.local}/health`);
    }
  }

  log(`Starting the dashboard on ${platformUrl} (${fresh ? "empty" : "earlier reports kept"}; uploads only; test cases: ${env.TCM_ADAPTER ?? 'mock'}, defects: ${env.DEFECTS_ADAPTER ?? 'mock'})`);
  start(process.execPath, [platformEntry], {
    cwd: root,
    env: {
      ...env,
      PORT: String(port),
      RESULTS_ADAPTER: 'uploads',
      // While TestRail is unavailable (e.g. an expired trial), its test cases are read from this local copy.
      TESTRAIL_FALLBACK_CASES: env.TESTRAIL_FALLBACK_CASES ?? path.join(demoDir, 'test-cases', 'test-cases.json'),
      TESTRAIL_KEY_MAP_FILE: env.TESTRAIL_KEY_MAP_FILE ?? path.join(root, 'test-case-management', 'testrail', 'mapping', 'testrail-key-map.json'),
      SEED_DEMO_DATA: 'false',
      DB_PATH: path.join(dataDir, 'triage.db'),
      UPLOADS_DIR: path.join(dataDir, 'uploads'),
      REVALIDATION_ADAPTER: 'live',
      // Each upload's failures are re-run on the environment chosen in the upload dialog.
      PLAYWRIGHT_BASE_URL_DEVELOP: shops.find((s) => s.name === 'develop').url,
      PLAYWRIGHT_BASE_URL_STAGING: shops.find((s) => s.name === 'staging').url,
      PLAYWRIGHT_MCP_EXECUTABLE_PATH: env.PLAYWRIGHT_MCP_EXECUTABLE_PATH || env.DEMO_CHROME_PATH || bundledChromium(),
      PLAYWRIGHT_MCP_HEADLESS: headed ? 'false' : 'true',
      ...(headed ? { PLAYWRIGHT_MCP_STEP_DELAY_MS: env.PLAYWRIGHT_MCP_STEP_DELAY_MS ?? '600' } : {}),
    },
  });
  await waitFor(`${platformUrl}/api/health`, 60_000);

  if (!/^(0|false|no)$/i.test(env.OPEN_DASHBOARD ?? '')) openBrowser(platformUrl);
  log(`Dashboard ready: ${platformUrl} — click "Upload Allure results".`);
  console.log(`  Sample uploads: ${path.relative(root, path.join(demoDir, 'sample-allure-results'))}\\{go,no-go,hold}.zip`);
  for (const shop of shops) console.log(`  ${shop.label} demo shop: ${shop.url}`);
  console.log('  Press Ctrl+C to stop the dashboard and the demo shops.');
} catch (err) {
  console.error(`\n[upload-test] ${err.message}`);
  shutdown(1);
}
