// Shared by the launchers: starts the dashboard (upload-only) for one application under test.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PLATFORM_ENTRY = path.join(ROOT, 'platform', 'server', 'dist', 'platform', 'server', 'src', 'index.js');
export const APPLICATIONS_DIR = path.join(ROOT, 'applications');

const children = [];
export const log = (tag, msg) => console.log(`\n[${tag}] ${msg}`);

export function start(cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
  children.push(child);
  return child;
}
export async function isUp(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}
export async function waitFor(url, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await isUp(url)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} did not come up within ${timeoutMs / 1000}s`);
}
export function shutdown(code = 0) {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function openBrowser(url, tag) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' });
  child.on('error', () => log(tag, `Open ${url} in your browser.`));
  child.unref();
}
/** Playwright's bundled Chromium, for Playwright MCP re-runs, when installed. */
function bundledChromium() {
  try {
    const exe = createRequire(path.join(ROOT, 'package.json'))('@playwright/test').chromium.executablePath();
    if (fs.existsSync(exe)) return exe;
  } catch {}
  return '';
}

/** applications/<app>/application.json, or an error naming the known applications. */
export function readApplication(app) {
  const file = path.join(APPLICATIONS_DIR, app ?? '', 'application.json');
  if (!app || !fs.existsSync(file)) {
    const known = fs.readdirSync(APPLICATIONS_DIR).filter((d) => !d.startsWith('_') && fs.existsSync(path.join(APPLICATIONS_DIR, d, 'application.json')));
    throw new Error(`${app ? `Unknown application "${app}"` : 'Name the application to test'}. Known applications: ${known.join(', ') || 'none'}. ` +
      'To add one, copy applications\\_template (see applications\\README.md).');
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Starts the dashboard for `app`: uploads only, Playwright MCP re-runs on the profile's environment URLs.
 * Settings come from the shell, then applications/<app>/application.json, then .env (the server loads both).
 * Reports are kept in dataDir between launches; FRESH=1 starts empty.
 */
export async function startDashboard({ app, dataDir: defaultDataDir, env = {}, tag = 'dashboard' }) {
  const profile = readApplication(app);
  const shell = process.env;
  // DASHBOARD_DATA_DIR keeps a second dashboard's reports apart (e.g. for a trial run).
  const dataDir = shell.DASHBOARD_DATA_DIR ? path.resolve(shell.DASHBOARD_DATA_DIR) : defaultDataDir;
  const port = Number(shell.PORT ?? 4000);
  const url = `http://localhost:${port}`;
  const headed = !/^(0|false|no)$/i.test(shell.HEADED ?? '');

  if (!fs.existsSync(PLATFORM_ENTRY)) throw new Error('Run `npm run build` first (the .cmd launchers do this for you).');
  if (await isUp(`${url}/api/health`)) {
    throw new Error(`Another dashboard is already running on ${url}. Close it (Ctrl+C in its window) and start again, so this one can start.`);
  }
  const fresh = /^(1|true|yes)$/i.test(shell.FRESH ?? '');
  if (fresh) fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  log(tag, `Starting the dashboard for ${profile.name} on ${url} (${fresh ? 'empty' : 'earlier reports kept'}; uploads only)`);
  start(process.execPath, [PLATFORM_ENTRY], {
    cwd: ROOT,
    env: {
      ...shell,
      APP: app,
      PORT: String(port),
      RESULTS_ADAPTER: 'uploads',
      SEED_DEMO_DATA: 'false',
      DB_PATH: path.join(dataDir, 'triage.db'),
      UPLOADS_DIR: path.join(dataDir, 'uploads'),
      REVALIDATION_ADAPTER: 'live',
      PLAYWRIGHT_MCP_EXECUTABLE_PATH: shell.PLAYWRIGHT_MCP_EXECUTABLE_PATH || shell.DEMO_CHROME_PATH || bundledChromium(),
      PLAYWRIGHT_MCP_HEADLESS: headed ? 'false' : 'true',
      ...(headed ? { PLAYWRIGHT_MCP_STEP_DELAY_MS: shell.PLAYWRIGHT_MCP_STEP_DELAY_MS ?? '600' } : {}),
      ...env,
    },
  });
  await waitFor(`${url}/api/health`, 60_000);
  if (!/^(0|false|no)$/i.test(shell.OPEN_DASHBOARD ?? '')) openBrowser(url, tag);
  log(tag, `Dashboard ready: ${url} — click "Upload Allure results".`);
  for (const [name, e] of Object.entries(profile.environments ?? {})) console.log(`  ${name[0].toUpperCase()}${name.slice(1)}: ${env[`PLAYWRIGHT_BASE_URL_${name.toUpperCase()}`] ?? e.url}`);
  return { url, profile };
}
