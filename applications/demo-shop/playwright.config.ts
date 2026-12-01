import { defineConfig } from '@playwright/test';

const env = process.env;
// Headed by default so the run is visible; HEADED=0 runs headless (CI).
const headed = !/^(0|false|no)$/i.test(env.HEADED ?? '');

export default defineConfig({
  testDir: './automation-scripts',
  timeout: 15_000,
  retries: 0,
  workers: headed ? 1 : 4,
  use: {
    baseURL: env.SHOP_URL ?? 'http://127.0.0.1:4100',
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
        environmentInfo: { RELEASE: env.DEMO_RELEASE ?? '1.0.0', BUILD: env.DEMO_BUILD ?? 'local', ENVIRONMENT: 'local-demo' },
      },
    ],
  ],
});
