import fs from 'fs';
import path from 'path';
import { defineConfig } from '@playwright/test';
import { shopEnvironment } from './app/environments.mjs';

const env = process.env;
// Headed by default so the run is visible; HEADED=0 runs headless (CI).
const headed = !/^(0|false|no)$/i.test(env.HEADED ?? '');
// SUITE=go|no-go|hold runs one release-decision suite (automation-scripts/suites/<suite>);
// SUITE=all runs every spec (regression + all suites) as one pool; unset runs the regular regression specs.
const suite = env.SUITE?.trim().toLowerCase() || null;
const all = suite === 'all';
// SHOP_ENV=develop|staging runs against that environment's shop (start it with npm run shop:develop / shop:staging)
// and records the environment in the Allure results.
const shopEnv = shopEnvironment(env.SHOP_ENV);
const suiteDir = suite && !all ? `./automation-scripts/suites/${suite}` : null;
if (suiteDir && !fs.existsSync(path.join(__dirname, suiteDir))) throw new Error(`Unknown SUITE "${suite}" (expected go, no-go, hold or all).`);

export default defineConfig({
  testDir: suiteDir ?? './automation-scripts',
  testIgnore: suiteDir || all ? undefined : '**/suites/**',
  timeout: 15_000,
  retries: 0,
  workers: headed ? 1 : 4,
  use: {
    baseURL: env.SHOP_URL ?? shopEnv?.url ?? 'http://127.0.0.1:4100',
    screenshot: 'only-on-failure',
    headless: !headed,
    launchOptions: {
      ...(env.DEMO_CHROME_PATH ? { executablePath: env.DEMO_CHROME_PATH } : {}),
      // Slow headed runs down so they can be followed on screen.
      ...(headed ? { slowMo: Number(env.SLOW_MO ?? 400) } : {}),
    },
  },
  reporter: [
    ['list'],
    [
      'allure-playwright',
      {
        resultsDir: env.ALLURE_RUN_DIR ?? 'allure-reports/local',
        environmentInfo: { RELEASE: env.DEMO_RELEASE ?? '1.0.0', BUILD: env.DEMO_BUILD ?? 'local', ENVIRONMENT: shopEnv?.name ?? 'local-demo' },
      },
    ],
  ],
});
