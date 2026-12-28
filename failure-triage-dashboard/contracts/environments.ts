/**
 * Application environments a run can be uploaded for. Playwright MCP re-runs open the chosen environment's
 * application URL, and every URL a re-run opens must name that environment (e.g. dev.myapp.com, staging.myapp.com),
 * so a Develop run is never re-checked against Staging or production.
 */
export type AppEnvironment = 'develop' | 'staging';

export const APP_ENVIRONMENTS: ReadonlyArray<{ value: AppEnvironment; label: string; keyword: string; setting: string }> = [
  { value: 'develop', label: 'Develop', keyword: '"dev" or "develop"', setting: 'PLAYWRIGHT_BASE_URL_DEVELOP' },
  { value: 'staging', label: 'Staging', keyword: '"staging"', setting: 'PLAYWRIGHT_BASE_URL_STAGING' },
];

/** The environment a run's environment name stands for (develop, Development, DEV → develop; staging, Stage → staging), or null. */
export function appEnvironment(name: string | null | undefined): AppEnvironment | null {
  const n = (name ?? '').trim().toLowerCase();
  if (/^dev(elop(ment)?)?$/.test(n)) return 'develop';
  if (/^stag(e|ing)$/.test(n)) return 'staging';
  return null;
}

export const environmentInfo = (env: AppEnvironment) => APP_ENVIRONMENTS.find((e) => e.value === env)!;

/** "dev" / "develop" / "development" or "staging" as a whole word of the URL's host or path ("/devices" does not count). */
const KEYWORD: Record<AppEnvironment, RegExp> = {
  develop: /(^|[^a-z])dev(elop(ment)?)?([^a-z]|$)/,
  staging: /(^|[^a-z])staging([^a-z]|$)/,
};

export function urlMatchesEnvironment(url: string, env: AppEnvironment): boolean {
  let hostAndPath: string;
  try {
    const u = new URL(url);
    hostAndPath = `${u.hostname}${u.pathname}`;
  } catch {
    hostAndPath = url;
  }
  return KEYWORD[env].test(hostAndPath.toLowerCase());
}

/** Why a URL may not be opened for an environment, or null when it may. */
export function environmentUrlProblem(url: string, env: AppEnvironment): string | null {
  const e = environmentInfo(env);
  return urlMatchesEnvironment(url, env) ? null : `${url} is not a ${e.label} URL: it must contain ${e.keyword}`;
}
