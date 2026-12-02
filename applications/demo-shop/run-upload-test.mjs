// One-click test of the dashboard's "Upload Allure results" feature:
// demo shop (with the suite's bug) -> release-decision suite -> zip of its allure-results ->
// platform (live Playwright MCP) -> upload through the API -> live progress -> GO / NO-GO / HOLD -> dashboard.
// Usage: node run-upload-test.mjs --suite=go|no-go|hold   (or SUITE=...)
import { spawn, spawnSync } from 'node:child_process';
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

const SUITES = { go: { bugs: '', expected: 'GO' }, 'no-go': { bugs: 'vat', expected: 'NO_GO' }, hold: { bugs: 'search', expected: 'HOLD' } };
const suite = (process.argv.find((a) => a.startsWith('--suite='))?.slice(8) ?? env.SUITE ?? 'no-go').trim().toLowerCase();
if (!SUITES[suite]) {
  console.error(`[upload-test] Unknown suite "${suite}" (expected ${Object.keys(SUITES).join(', ')}).`);
  process.exit(1);
}
const bugs = env.BUGS ?? SUITES[suite].bugs;
const headed = !/^(0|false|no)$/i.test(env.HEADED ?? '');
const shopPort = Number(env.SHOP_PORT ?? 4100);
const shopUrl = `http://127.0.0.1:${shopPort}`;
const port = Number(env.PORT ?? 4000);
const platformUrl = `http://localhost:${port}`;
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
// Outside allure-reports/live on purpose: the platform's folder watcher must not pick the run up; it arrives by upload.
const runDir = path.join(demoDir, 'allure-reports', 'upload-test', `${suite}-${stamp}`);
const resultsDir = path.join(runDir, 'allure-results');
const zipFile = path.join(runDir, `${suite}-allure-results.zip`);
const children = [];

const log = (msg) => console.log(`\n[upload-test] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = (cmd, args, opts) => {
  const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
  children.push(child);
  return child;
};
const exited = (child) => new Promise((resolve) => child.on('exit', (code) => resolve(code)));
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
    await sleep(300);
  }
  throw new Error(`${url} did not come up within ${timeoutMs / 1000}s`);
}
async function api(method, url, body, headers = { 'content-type': 'application/json' }) {
  const res = await fetch(`${platformUrl}${url}`, { method, headers, body });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const details = data?.details?.length ? `\n  - ${data.details.join('\n  - ')}` : '';
    throw new Error(`${method} ${url} failed (${res.status}): ${data?.error ?? res.statusText}${details}`);
  }
  return data;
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

  // 1. Demo shop with the suite's bug (it is also what Playwright MCP re-runs against).
  if (await isUp(`${shopUrl}/health`)) {
    const running = await fetch(`${shopUrl}/api/build`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const want = bugs.split(',').map((s) => s.trim()).filter(Boolean).sort().join(',');
    const have = running ? [...running.bugs].sort().join(',') : null;
    if (have !== want) {
      throw new Error(`A demo shop on port ${shopPort} is running with bugs "${have ?? 'unknown'}", but the ${suite} suite needs "${want || 'none'}". ` +
        'Close the window running it (Ctrl+C) and start again.');
    }
    log(`Demo shop already running on ${shopUrl} with the right bugs — reusing it.`);
  } else {
    log(`Starting demo shop on ${shopUrl} with injected bugs: ${bugs || 'none'}`);
    start(process.execPath, [path.join(demoDir, 'app', 'server.mjs')], { env: { ...env, SHOP_PORT: String(shopPort), BUGS: bugs } });
    await waitFor(`${shopUrl}/health`);
  }

  // 2. Run the suite; its Allure results are what we upload.
  log(`Running the "${suite}" suite (expected: ${SUITES[suite].expected.replace('_', '-')})${headed ? ' headed' : ''} -> ${path.relative(root, resultsDir)}`);
  const run = start(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['playwright', 'test'], {
    cwd: demoDir,
    shell: process.platform === 'win32',
    env: { ...env, SUITE: suite, SHOP_URL: shopUrl, ALLURE_RUN_DIR: resultsDir, DEMO_BUILD: `upload-${suite}-${stamp}` },
  });
  const code = await exited(run);
  if (!fs.existsSync(resultsDir) || !fs.readdirSync(resultsDir).some((f) => f.endsWith('-result.json'))) {
    throw new Error('The suite produced no Allure results; see the Playwright output above.');
  }
  log(`Playwright finished with exit code ${code}${code ? ' (failures are expected for no-go and hold)' : ''}.`);

  // 3. Zip the allure-results folder, as a user would before uploading.
  let uploadFiles;
  if (process.platform === 'win32') {
    const zip = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${resultsDir}' -DestinationPath '${zipFile}' -Force`], { stdio: 'inherit' });
    if (zip.status !== 0) throw new Error('Could not create the .zip with Compress-Archive.');
    uploadFiles = [zipFile];
    log(`Zipped the results: ${path.relative(root, zipFile)} (${Math.round(fs.statSync(zipFile).size / 1024)} KB)`);
  } else {
    uploadFiles = fs.readdirSync(resultsDir).map((f) => path.join(resultsDir, f));
    log(`Uploading the allure-results folder (${uploadFiles.length} files).`);
  }

  // 4. Dashboard with live Playwright MCP re-runs against the shop (reused if already running).
  if (await isUp(`${platformUrl}/api/health`)) {
    log(`Dashboard already running on ${platformUrl} — uploading to it. Its Playwright MCP re-runs use the base URL it was started with.`);
  } else {
    log(`Starting the dashboard on ${platformUrl} (Playwright MCP re-runs against ${shopUrl}; test cases: ${env.TCM_ADAPTER ?? 'mock'}, defects: ${env.DEFECTS_ADAPTER ?? 'mock'})`);
    start(process.execPath, [platformEntry], {
      cwd: root,
      env: {
        ...env,
        PORT: String(port),
        REVALIDATION_ADAPTER: 'live',
        PLAYWRIGHT_BASE_URL: shopUrl,
        PLAYWRIGHT_MCP_EXECUTABLE_PATH: env.PLAYWRIGHT_MCP_EXECUTABLE_PATH || env.DEMO_CHROME_PATH || bundledChromium(),
        PLAYWRIGHT_MCP_HEADLESS: headed ? 'false' : 'true',
        ...(headed ? { PLAYWRIGHT_MCP_STEP_DELAY_MS: env.PLAYWRIGHT_MCP_STEP_DELAY_MS ?? '600' } : {}),
      },
    });
    await waitFor(`${platformUrl}/api/health`, 60_000);
  }

  // 5. Upload exactly as the dashboard dialog does: start -> send files -> complete.
  log('Uploading to the dashboard…');
  const { uploadId } = await api('POST', '/api/uploads', JSON.stringify({ release: env.DEMO_RELEASE ?? '1.0.0', environment: 'local-demo', build: `upload-${suite}-${stamp}` }));
  for (const file of uploadFiles) {
    await api('PUT', `/api/uploads/${uploadId}/files/${encodeURIComponent(path.basename(file))}`, fs.readFileSync(file), { 'content-type': 'application/octet-stream' });
  }
  const { executionId, validation: v } = await api('POST', `/api/uploads/${uploadId}/complete`);
  log(`Validated: ${v.tests} test(s) — ${v.passed} passed, ${v.failed} failed, ${v.broken} broken, ${v.skipped} skipped (release ${v.release}, ${v.environment}).`);
  for (const w of v.warnings) console.log(`  ! ${w}`);

  // 6. Follow the assessment step by step.
  log(`Assessing ${executionId} (failures are re-run through Playwright MCP; this takes a few minutes)…`);
  const LABELS = { RESULTS: 'Results', TEST_CASES: 'Test cases', DEFECTS: 'History + Jira', TRIAGE: 'Triage + MCP', DECISION: 'Decision' };
  const shown = {};
  let progress;
  for (const until = Date.now() + Number(env.ASSESSMENT_TIMEOUT_MS ?? 15 * 60_000); Date.now() < until; await sleep(1000)) {
    progress = await api('GET', `/api/executions/${encodeURIComponent(executionId)}/progress`).catch(() => null);
    for (const [step, detail] of Object.entries(progress?.details ?? {})) {
      if (shown[step] !== detail) console.log(`  ${LABELS[step].padEnd(15)} ${detail}`);
      shown[step] = detail;
    }
    if (progress && progress.state !== 'RUNNING') break;
  }
  if (progress?.state === 'DONE') {
    const label = progress.decision.replace('_', '-');
    log(`Decision: ${label}${progress.decision === SUITES[suite].expected ? '' : `  (WARNING: the ${suite} suite is designed to give ${SUITES[suite].expected.replace('_', '-')})`}`);
  } else if (progress?.state === 'FAILED') {
    log(`Assessment failed: ${progress.error}`);
  } else {
    log('Assessment still running; the dashboard will show it when it finishes.');
  }
  // EXIT_WHEN_DONE=1 (CI): stop what this run started; exit code 0 only when the expected decision was reached.
  if (/^(1|true|yes)$/i.test(env.EXIT_WHEN_DONE ?? '')) shutdown(progress?.decision === SUITES[suite].expected ? 0 : 1);
  if (!/^(0|false|no)$/i.test(env.OPEN_DASHBOARD ?? '')) openBrowser(platformUrl);
  log(`Dashboard: ${platformUrl}  ·  Demo shop: ${shopUrl}  ·  Uploaded zip: ${path.relative(root, zipFile)}`);
  if (children.some((c) => c.exitCode === null)) log('Press Ctrl+C to stop the shop and dashboard started by this window.');
  else process.exit(0);
} catch (err) {
  console.error(`\n[upload-test] ${err.message}`);
  shutdown(1);
}
