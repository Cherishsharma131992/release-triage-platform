import fs from 'fs';
import path from 'path';
import { APPLICATIONS_DIR } from '../../contracts/paths';

/**
 * applications/<app>/application.json: everything the platform needs to know about one application under test.
 * Paths are relative to the application's folder. Secrets (API keys, passwords) never go here: they stay in .env.
 */
export interface ApplicationProfile {
  name: string;
  description?: string;
  /** Application URL per environment chosen in "Upload Allure results". */
  environments?: { develop?: { url: string }; staging?: { url: string } };
  testManagement?: {
    /** testrail | zephyr | file (a local test-cases.json) | mock, or the mode of any other registered test management plugin. */
    tool: string;
    /** TestRail project name or Zephyr project key. */
    project?: string;
    /** The test cases as written for the import (and the local copy). */
    testCases?: string;
    /** Local key → tool ID map written by the import, e.g. { "DEMO-T1": "C46" }. */
    keyMap?: string;
    /** TestRail only: read testCases while TestRail is unavailable (expired trial, outage). */
    useLocalCopyWhenUnavailable?: boolean;
  };
  projectManagement?: {
    /** jira | file (a local issues JSON) | mock, or the mode of any other registered project management plugin. */
    tool: string;
    /** Jira project keys; leave out to use JIRA_PROJECT_KEYS from .env. */
    projectKeys?: string[];
    /** file only: the issues JSON. */
    issues?: string;
  };
}

export const applicationDir = (app: string) => path.join(APPLICATIONS_DIR, app);

export function readApplicationProfile(app: string): ApplicationProfile {
  const file = path.join(applicationDir(app), 'application.json');
  if (!fs.existsSync(file)) {
    const known = fs.existsSync(APPLICATIONS_DIR)
      ? fs.readdirSync(APPLICATIONS_DIR).filter((d) => !d.startsWith('_') && fs.existsSync(path.join(APPLICATIONS_DIR, d, 'application.json')))
      : [];
    throw new Error(`Unknown application "${app}": ${file} not found. Known applications: ${known.join(', ') || 'none'}.`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as ApplicationProfile;
}

/** Tool names that differ from their plugin mode; any other name is used as the mode (e.g. a new plugin 'xray'). */
const TCM_MODE: Record<string, string> = { zephyr: 'live' };
const DEFECTS_MODE: Record<string, string> = { jira: 'live' };

/** The settings an application profile stands for, as environment variables. */
export function applicationSettings(app: string, profile: ApplicationProfile = readApplicationProfile(app)): Record<string, string> {
  const dir = applicationDir(app);
  const file = (p?: string) => (p ? path.resolve(dir, p) : undefined);
  const out: Record<string, string | undefined> = {
    APP: app,
    APP_NAME: profile.name,
    PLAYWRIGHT_BASE_URL_DEVELOP: profile.environments?.develop?.url,
    PLAYWRIGHT_BASE_URL_STAGING: profile.environments?.staging?.url,
  };
  const tm = profile.testManagement;
  if (tm) {
    if (!tm.tool) throw new Error(`${app}/application.json: testManagement.tool is missing`);
    out.TCM_ADAPTER = TCM_MODE[tm.tool] ?? tm.tool;
    out.TESTCASES_FILE = file(tm.testCases);
    out.TCM_KEY_MAP_FILE = file(tm.keyMap);
    if (tm.tool === 'testrail') {
      out.TESTRAIL_PROJECT = tm.project;
      out.TESTRAIL_KEY_MAP_FILE = file(tm.keyMap);
      if (tm.useLocalCopyWhenUnavailable) out.TESTRAIL_FALLBACK_CASES = file(tm.testCases);
    }
    if (tm.tool === 'zephyr') {
      out.ZEPHYR_PROJECT_KEY = tm.project;
      out.ZEPHYR_KEY_MAP_FILE = file(tm.keyMap);
    }
    if (tm.tool === 'file') out.ZEPHYR_TESTCASES_FILE = file(tm.testCases);
  }
  const pm = profile.projectManagement;
  if (pm) {
    if (!pm.tool) throw new Error(`${app}/application.json: projectManagement.tool is missing`);
    out.DEFECTS_ADAPTER = DEFECTS_MODE[pm.tool] ?? pm.tool;
    if (pm.projectKeys?.length) out.JIRA_PROJECT_KEYS = pm.projectKeys.join(',');
    if (pm.tool === 'file') out.JIRA_ISSUES_FILE = file(pm.issues);
  }
  return Object.fromEntries(Object.entries(out).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
}

/**
 * Applies APP's profile to process.env. Order of precedence: variables set in the shell, then the profile,
 * then .env (loaded afterwards, it never overrides).
 */
export function applyApplicationProfile(env: NodeJS.ProcessEnv = process.env): string | null {
  const app = env.APP?.trim();
  if (!app) return null;
  for (const [k, v] of Object.entries(applicationSettings(app))) if (env[k] === undefined) env[k] = v;
  return app;
}
