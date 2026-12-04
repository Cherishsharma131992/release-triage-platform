// Live end-to-end demo: demo shop with injected bugs -> real Playwright run with Allure output ->
// platform (live Allure + live Playwright MCP re-validation, Zephyr/Jira from JSON exports) -> dashboard.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const demoDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(demoDir, '..', '..');
const platformEntry = path.join(root, 'failure-triage-dashboard', 'server', 'dist', 'failure-triage-dashboard', 'server', 'src', 'index.js');
const live = path.join(demoDir, '.live');
// Settings from the repo-root .env (e.g. live Jira); variables already set in the shell win.
const envFile = process.env.ENV_FILE ?? path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;
const shopPort = Number(env.SHOP_PORT ?? 4100);
const shopUrl = `http://127.0.0.1:${shopPort}`;
const port = Number(env.PORT ?? 4000);
// SUITE=go|no-go|hold runs one release-decision suite (automation-scripts/suites/<suite>) against the shop build
// that produces that outcome; unset runs the regular regression specs.
const SUITES = {
  go: { bugs: '', expected: 'GO' },
  'no-go': { bugs: 'vat', expected: 'NO_GO' },
  hold: { bugs: 'search', expected: 'HOLD' },
  // Every spec (regression + the three suites) as one pool; the decision depends on which tests run.
  all: { bugs: 'vat,search', expected: null },
};
/** `--name=value` → "value", bare `--name` → "", absent → undefined. */
const arg = (name) => {
  const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? undefined : a.slice(name.length + 3);
};
const suiteArg = arg('suite');
// --tests=C54,C56,DEMO-T6 runs exactly those test cases (TestRail ids or DEMO-T keys), from any spec.
const testsArg = arg('tests') ?? env.TESTS;
const suite = testsArg ? 'all' : (suiteArg ?? env.SUITE)?.trim().toLowerCase() || null;
// --random[=MIN-MAX] runs a random MIN..MAX tests (default 5-8) from the selected pool instead of all of them.
const randomArg = arg('random') ?? env.RANDOM;
const randomRange = randomArg === undefined ? null : (/^(\d+)-(\d+)$/.exec(randomArg ?? '') ?? [, 5, 8]).slice(1, 3).map(Number);
if (suite && !SUITES[suite]) {
  console.error(`[demo] Unknown SUITE "${suite}" (expected ${Object.keys(SUITES).join(', ')}).`);
  process.exit(1);
}
const bugs = env.BUGS ?? (suite ? SUITES[suite].bugs : 'vat,search');
const release = env.DEMO_RELEASE ?? '1.0.0';
// Headed by default (suite and Playwright MCP re-runs); HEADED=0 runs headless (CI).
const headed = !/^(0|false|no)$/i.test(env.HEADED ?? '');
const runId = `demo-run-${testsArg ? 'selected-' : `${suite ? `${suite}-` : ''}${randomRange ? 'random-' : ''}`}${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')}`;
const resultsRoot = path.join(demoDir, 'allure-reports', 'live');
const children = [];

/** Chromium installed by `npx playwright install chromium`, reused for the Playwright MCP re-runs. */
function bundledChromium() {
  try {
    const exe = createRequire(path.join(demoDir, 'package.json'))('@playwright/test').chromium.executablePath();
    if (fs.existsSync(exe)) return exe;
  } catch {}
  console.warn('[demo] No Chromium from `npx playwright install chromium` found; Playwright MCP will look for Google Chrome.');
  return '';
}

const log = (msg) => console.log(`\n[demo] ${msg}`);

function start(cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
  children.push(child);
  return child;
}

/**
 * Resolves test-case keys (TestRail ids like C54, or DEMO-T9) to "file:line" filters: each test is
 * tagged in its spec with zephyr('DEMO-T…'), and the TestRail key map translates C-ids to DEMO-T keys.
 */
function testsForKeys(list) {
  const keyMapFile = path.join(root, 'test-case-management', 'testrail', 'mapping', 'testrail-key-map.json');
  const keyMap = fs.existsSync(keyMapFile) ? JSON.parse(fs.readFileSync(keyMapFile, 'utf8')) : {};
  const toLocal = Object.fromEntries(Object.entries(keyMap).map(([local, tr]) => [String(tr).toUpperCase(), local]));
  const scriptsDir = path.join(demoDir, 'automation-scripts');
  const located = new Map();
  for (const file of fs.readdirSync(scriptsDir, { recursive: true }).filter((f) => f.endsWith('.spec.ts'))) {
    let testLine = 0;
    fs.readFileSync(path.join(scriptsDir, file), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*test\(/.test(line)) testLine = i + 1;
      const tag = /zephyr\('([^']+)'/.exec(line);
      if (tag && testLine) located.set(tag[1], `${file.replaceAll('\\', '/')}:${testLine}`);
    });
  }
  const wanted = list.split(/[,\s]+/).filter(Boolean).map((k) => k.toUpperCase());
  const missing = wanted.filter((k) => !located.has(toLocal[k] ?? k));
  if (missing.length) throw new Error(`Unknown test case(s): ${missing.join(', ')}. Use TestRail ids (C54) or DEMO-T keys (DEMO-T9).`);
  return [...new Set(wanted.map((k) => located.get(toLocal[k] ?? k)))];
}

/** Lists the pool's tests as "file:line" filters and picks a random MIN..MAX of them. */
function pickRandomTests([min, max]) {
  const listed = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['playwright', 'test', '--list'], {
    cwd: demoDir,
    shell: process.platform === 'win32',
    encoding: 'utf8',
    env: { ...env, ...(suite ? { SUITE: suite } : {}) },
  });
  // "--list" prints "  <file>:<line>:<col> › <title>"; Playwright filters are regexes, so use forward slashes.
  const all = [...(listed.stdout ?? '').matchAll(/^\s+(\S+\.spec\.ts:\d+):\d+ /gm)].map((m) => m[1].replaceAll('\\', '/'));
  if (!all.length) throw new Error(`No tests found to pick from (playwright --list failed: ${listed.stderr?.trim() || listed.status}).`);
  const count = Math.min(all.length, min + Math.floor(Math.random() * (Math.max(min, max) - min + 1)));
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, count);
}

const exited = (child) => new Promise((resolve) => child.on('exit', (code) => resolve(code)));

async function isUp(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

async function waitFor(url, timeoutMs = 20_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} did not come up within ${timeoutMs}ms`);
}

/** True once the platform lists the run, i.e. it reads this demo's live Allure results. */
async function listsRun(platformUrl, executionId, timeoutMs = 20_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if ((await (await fetch(`${platformUrl}/api/executions`)).json()).some((e) => e.executionId === executionId)) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return false;
}

/** First port from `from` that nothing is listening on. */
async function freePort(from) {
  for (let p = from; p < from + 50; p++) {
    const free = await new Promise((resolve) => {
      const srv = net.createServer().once('error', () => resolve(false)).once('listening', () => srv.close(() => resolve(true)));
      srv.listen(p);
    });
    if (free) return p;
  }
  throw new Error(`No free port found from ${from}.`);
}

/** Polls the platform until the run has an assessment (Playwright MCP re-runs included). */
async function waitForAssessment(platformUrl, executionId, timeoutMs = Number(env.ASSESSMENT_TIMEOUT_MS ?? 15 * 60_000)) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const item = (await (await fetch(`${platformUrl}/api/assessments`)).json()).find((a) => a.executionId === executionId);
      if (item) return await (await fetch(`${platformUrl}/api/assessments/${item.id}`)).json();
    } catch {}
    await new Promise((r) => setTimeout(r, 5_000));
  }
  return null;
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
  if (!fs.existsSync(platformEntry)) throw new Error('Run `npm run build` first (or use `npm run demo:live`).');
  fs.mkdirSync(resultsRoot, { recursive: true });

  // Reuse an already-running shop/platform instead of crashing on EADDRINUSE.
  if (await isUp(`${shopUrl}/health`)) {
    log(`Demo shop already running on ${shopUrl} — reusing it.`);
    const running = await fetch(`${shopUrl}/api/build`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const want = bugs.split(',').map((s) => s.trim()).filter(Boolean).sort().join(',');
    const have = running ? [...running.bugs].sort().join(',') : null;
    if (have !== want) {
      console.warn(`[demo] WARNING: the running shop has bugs "${have ?? 'unknown'}" but this run expects "${want || 'none'}". ` +
        `Stop it (port ${shopPort}) so the demo can start the right build, or the decision may differ.`);
    }
  } else {
    log(`Starting demo shop on ${shopUrl} with injected bugs: ${bugs || 'none'}`);
    start(process.execPath, [path.join(demoDir, 'app', 'server.mjs')], { env: { ...env, SHOP_PORT: String(shopPort), BUGS: bugs } });
    await waitFor(`${shopUrl}/health`);
  }

  const runDir = path.join(resultsRoot, runId);
  const picked = testsArg ? testsForKeys(testsArg) : randomRange ? pickRandomTests(randomRange) : [];
  const pool = suite === 'all' ? 'all tests (regression + go/no-go/hold suites)' : suite ? `the "${suite}" suite` : 'the regression specs';
  if (testsArg) {
    log(`Running ${picked.length} selected test(s) (${testsArg}):\n${picked.map((t) => `  ${t}`).join('\n')}`);
  } else if (picked.length) {
    log(`Random run: picked ${picked.length} test(s) from ${pool}:\n${picked.map((t) => `  ${t}`).join('\n')}`);
  } else {
    log(`Running ${suite && SUITES[suite].expected ? `the "${suite}" release-decision suite (expected: ${SUITES[suite].expected})` : pool}`);
  }
  log(`Playwright${headed ? ' (headed, slowed down)' : ''} -> Allure results in ${path.relative(root, runDir)}`);
  // Windows needs a shell to run npx.cmd (Node refuses to spawn .cmd files directly).
  const playwrightRun = start(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['playwright', 'test', ...picked], {
    cwd: demoDir,
    shell: process.platform === 'win32',
    env: { ...env, SHOP_URL: shopUrl, ALLURE_RUN_DIR: runDir, DEMO_BUILD: runId, DEMO_RELEASE: release, ...(suite ? { SUITE: suite } : {}) },
  });
  const code = await exited(playwrightRun);
  fs.writeFileSync(path.join(runDir, 'executor.json'), JSON.stringify({ name: 'Local demo (Playwright)', type: 'local', buildName: runId }, null, 2));
  log(`Playwright finished with exit code ${code}${code ? ' (failures are expected: the shop has injected bugs)' : ' (all tests passed)'}.`);

  const browserPath = env.PLAYWRIGHT_MCP_EXECUTABLE_PATH || env.DEMO_CHROME_PATH || bundledChromium();
  let platformPort = port;
  let platformUrl = `http://localhost:${platformPort}`;
  let reuse = await isUp(`${platformUrl}/api/health`);
  // A dashboard on that port that does not list this run (e.g. the upload-only one from run-upload-test)
  // would never assess it; start a separate platform instead of waiting for nothing.
  if (reuse && !(await listsRun(platformUrl, runId))) {
    platformPort = await freePort(port + 1);
    console.warn(`[demo] WARNING: the dashboard already running on ${platformUrl} does not read the live demo results ` +
      `(probably the upload-only dashboard from run-upload-test). Starting a separate one on port ${platformPort}.`);
    platformUrl = `http://localhost:${platformPort}`;
    reuse = false;
  }
  if (reuse) {
    log(`Platform already running on ${platformUrl} — its watcher will assess ${runId} automatically.`);
  } else {
    log(`Starting the platform on ${platformUrl} (live Allure + Playwright MCP; test cases: ${env.TCM_ADAPTER ?? 'file'}, defects: ${env.DEFECTS_ADAPTER ?? 'file'})`);
    start(process.execPath, [platformEntry], {
      cwd: root,
      env: {
        ...env,
        PORT: String(platformPort),
        DB_PATH: path.join(live, 'triage.db'),
        RESULTS_ADAPTER: 'live',
        ALLURE_RESULTS_DIR: resultsRoot,
        TCM_ADAPTER: env.TCM_ADAPTER ?? 'file',
        ZEPHYR_TESTCASES_FILE: path.join(demoDir, 'test-cases', 'test-cases.json'),
        DEFECTS_ADAPTER: env.DEFECTS_ADAPTER ?? 'file',
        JIRA_ISSUES_FILE: path.join(root, 'project-management', 'jira', 'data', 'jira-issues.json'),
        REVALIDATION_ADAPTER: 'live',
        PLAYWRIGHT_BASE_URL: shopUrl,
        PLAYWRIGHT_MCP_EXECUTABLE_PATH: browserPath,
        PLAYWRIGHT_MCP_HEADLESS: headed ? 'false' : 'true',
        ...(headed ? { PLAYWRIGHT_MCP_STEP_DELAY_MS: env.PLAYWRIGHT_MCP_STEP_DELAY_MS ?? '600' } : {}),
      },
    });
  }
  log(`Waiting for the dashboard to triage ${runId} (failures are re-run through Playwright MCP; this takes a few minutes)...`);
  const assessment = await waitForAssessment(platformUrl, runId);
  if (assessment) {
    const executed = assessment.failures.filter((f) => f.validation.attempts.length > 0);
    const passed = executed.filter((f) => f.validation.status === 'NOT_REPRODUCED');
    const id = (f) => f.testCaseKey ?? f.testName;
    log(`Assessed ${runId}: ${assessment.decision.decision}. ${assessment.failures.length} failures, ${executed.length} re-run in Playwright MCP ` +
      `(passed: ${passed.map(id).join(', ') || 'none'}; still failing: ${executed.filter((f) => !passed.includes(f)).map(id).join(', ') || 'none'}).`);
    if (suite && !picked.length && SUITES[suite].expected && assessment.decision.decision !== SUITES[suite].expected) {
      console.warn(`[demo] WARNING: the "${suite}" suite is designed to produce ${SUITES[suite].expected} but got ${assessment.decision.decision}. ` +
        'Check the failed release criteria on the dashboard (e.g. a live Jira issue matched a failure, or the shop ran with other bugs).');
    }
  } else {
    log(`${runId} is not assessed yet; the dashboard will show it once triage finishes.`);
  }
  if (!/^(0|false|no)$/i.test(env.OPEN_DASHBOARD ?? '')) openBrowser(platformUrl);
  log(`Dashboard: ${platformUrl}  ·  Demo shop: ${shopUrl}  ·  Ctrl+C to stop. Re-run the demo to add another execution.`);
} catch (err) {
  console.error(`[demo] ${err.message}`);
  shutdown(1);
}
