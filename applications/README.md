# Applications under test

One folder per application the platform tests. The platform code never changes for a new application: everything it needs to know about one lives in that application's folder.

```
applications/<app>/
  application.json        Required. URLs per environment, test management tool, project management tool
  test-cases/
    test-cases.json       The test cases: import source for TestRail/Zephyr, and the local copy while TestRail is down
  mapping/
    testrail-key-map.json Local key -> TestRail ID ({ "MYAPP-T1": "C120" }), written by the import
  automation-scripts/     Optional: the app's automation, if it lives in this repo
  .dashboard-data/        Created by the launcher: saved reports and uploads (git-ignored)
```

## Adding an application

1. **Copy the template.** Copy `_template` to a new folder named after the app, e.g. `applications/billing-portal`. The folder name is the app's ID in every command.
2. **Fill in `application.json`:**

   | Field | What to put |
   |---|---|
   | `name` | Name shown in the launcher and used as the TestRail section for imports |
   | `environments.develop.url` | Develop URL; must contain `dev` or `develop`, e.g. `https://dev.billing.example.com` |
   | `environments.staging.url` | Staging URL; must contain `staging` |
   | `testManagement.tool` | `testrail`, `zephyr`, `file` (only the local `test-cases.json`) or `mock` |
   | `testManagement.project` | TestRail project name, or Zephyr project key. Leave out to use `TESTRAIL_PROJECT` / `ZEPHYR_PROJECT_KEY` from `.env` |
   | `testManagement.testCases` | Path to the test cases, relative to the app folder (normally `test-cases/test-cases.json`) |
   | `testManagement.keyMap` | Path to the key map (normally `mapping/testrail-key-map.json`) |
   | `testManagement.useLocalCopyWhenUnavailable` | TestRail only: `true` reads `testCases` while TestRail can't be reached |
   | `projectManagement.tool` | `jira`, `file` (a local issues JSON, set `issues`) or `mock` |
   | `projectManagement.projectKeys` | Jira project keys, e.g. `["BILL"]`. Leave out to use `JIRA_PROJECT_KEYS` from `.env` |

   **No secrets here.** Jira, TestRail and AI accounts (URLs, emails, tokens, API keys) stay in the repo-root `.env`, shared by all applications.
3. **Write or import the test cases.** Each step must use the step format Playwright MCP can run (`Navigate to /login`, `Enter "x" into "Email"`, `Click button "Sign in"`, expected text in `"quotes"`). Use relative paths like `/login`, so one case runs on both Develop and Staging. Then:
   ```
   npm run testrail:import -- --app=billing-portal --dry-run
   npm run testrail:import -- --app=billing-portal
   ```
   The import creates the cases in TestRail and writes `mapping/testrail-key-map.json`. If the cases already exist in TestRail, you can skip the import and keep `test-cases.json` only as the local copy.
4. **Link the automation to the test cases.** Each test's Allure result needs a TMS link named with its TestRail ID, e.g. `C120` (`allure.tms(url, "C120")` in Playwright/JS, `@TmsLink("C120")` in Java). Optionally add a `testSource` label with the script path for the Scripts to Fix Report.
5. **Start the dashboard for the app:**
   ```
   scripts\run-dashboard.cmd billing-portal
   ```
   or `npm run dashboard -- billing-portal`. Then click **Upload Allure results**, pick the run's `allure-results` folder (or a .zip), and choose Develop or Staging.

## How settings are combined

When the dashboard starts with `APP=<app>` (the launchers set it), each setting is taken from the first place that has it:

1. a variable set in the shell, e.g. `set TCM_ADAPTER=mock` before launching,
2. `applications/<app>/application.json`,
3. the repo-root `.env`.

So a profile can leave a field out and `.env` decides, and you can try something once from the shell without editing either file.

## Applications

| Folder | What it is |
|---|---|
| `demo-shop` | Sample shop used to demo the platform. `run-upload-test.cmd` starts its Develop and Staging copies locally and then the dashboard. |
| `_template` | Starting point for a new application. |
