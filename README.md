# AI-Powered Automation Failure Triage & Release Decision Platform

Single-page platform that turns an automation run into an evidence-backed **GO / NO-GO / HOLD** release recommendation for executives, without QA having to analyse each failure by hand. Failures are classified by a built-in, rule-based engine by default; an LLM (OpenAI or Anthropic) can optionally be plugged in.

```
Allure results ─► collect + fingerprint ─► history match ─► Jira Cloud correlation
     │                                                          │
Zephyr test cases ─────────────────────────────► Failure classification (explainable)
                                                                │
                              Playwright MCP re-validation (approved tests, N attempts)
                                                                │
                   Deterministic YAML release policy (+ waivers) ─► GO / NO-GO / HOLD
                                                                │
                                         Executive dashboard with drill-down evidence
```

## Quick start

```bash
nvm use            # Node 22
npm install
npm run build && npm start      # http://localhost:4000 (API + dashboard)
# or, for development with hot reload:
npm run dev                     # API :4000, dashboard :5173
npm test                        # server unit + integration tests
```

On start the platform seeds demo history/waivers and assesses three mock executions:

| Execution | Recommendation | Why |
|---|---|---|
| `2.14.0-rc.3` | NO-GO | Reproduced payment 500 on a business-critical flow, open critical VAT defect |
| `2.14.0-rc.4` | HOLD | Known promo defect without waiver, intermittent failure still needs validation |
| `2.14.0-rc.5` | GO | Only automation/environment noise; waived known defect |

## Live demo (no external accounts needed)

```bash
npx playwright install chromium   # once, or set DEMO_CHROME_PATH to an existing Chrome
npm run demo:live                 # dashboard: http://localhost:4000
```

This command runs a real pipeline end to end. Unless `.env` selects live tools, test cases and Jira issues come from JSON exports, because they need accounts:

1. Starts the **demo shop** (`applications/demo-shop/app`) with injected bugs (`BUGS=vat,search`).
2. Runs a **real Playwright suite** (`applications/demo-shop/automation-scripts`, 14 tests). The `allure-playwright` reporter writes real Allure results with real screenshots to `applications/demo-shop/allure-reports/live/<run>`.
3. Starts the platform with live Allure (`RESULTS_ADAPTER=live`) and **real Playwright MCP re-runs** (`REVALIDATION_ADAPTER=live`) against the shop. Zephyr test cases and Jira issues come from `applications/demo-shop/test-cases/test-cases.json` and `applications/demo-shop/jira/jira-issues.json` (`TCM_ADAPTER=file`, `DEFECTS_ADAPTER=file`).
4. Waits until the run is assessed (including the Playwright MCP re-runs), prints a summary, and opens the dashboard in your default browser (`OPEN_DASHBOARD=false` to skip).

| Test | Failure cause in the demo | Expected triage |
|---|---|---|
| DEMO-T6 German VAT | Real app bug (`vat`) | Reproduced by MCP → application defect, business-critical → NO-GO |
| DEMO-T4 Search | Real app bug (`search`), open Jira DEMO-101 | Matched to the existing Jira issue |
| DEMO-T9 Recommendations | Test waits too briefly | MCP re-run passes → timing/sync |
| DEMO-T10 Price labels | Bug in the test script (`TypeError`) | MCP re-run passes → automation script |
| DEMO-T11 Inventory health | Service not running (`ECONNREFUSED`) | Environment |
| DEMO-T12 Loyalty login | Seed user missing | Test data |

Chrome runs headed (visible) for both the suite and the Playwright MCP re-runs, slowed down so you can follow it (`SLOW_MO`, `PLAYWRIGHT_MCP_STEP_DELAY_MS`). Set `HEADED=0` for headless runs (CI); a dashboard started on its own (`npm start`) also re-runs headed unless `PLAYWRIGHT_MCP_HEADLESS=true`. Run it again to add another execution; history then marks repeats as recurring. Use `BUGS=` (empty) for a clean build.

### Release-decision suites (GO / NO-GO / HOLD)

Three 10-test suites under `applications/demo-shop/automation-scripts/suites/`. Each one produces a specific recommendation. The runner starts the shop with the bug set the suite needs; `BUGS=` overrides that. Each suite still produces its outcome when every bug is on.

```bash
npm run demo:go       # suites/go     shop BUGS=(none)          -> GO
npm run demo:no-go    # suites/no-go  shop BUGS=vat             -> NO-GO
npm run demo:hold     # suites/hold   shop BUGS=search          -> HOLD
# Playwright only (shop must already run): npm run e2e:go -w @rtp/demo-shop
```

| Suite | Test cases | Result | Why the policy decides it |
|---|---|---|---|
| `go` release smoke | DEMO-T15–T24 | 10/10 pass | Every rule passes, risk 0 |
| `no-go` checkout regression | DEMO-T25–T34 | 8/10 pass | DEMO-T31/T32 German VAT wrong (real `vat` bug), business-critical, reproduced by MCP → REL-001 (80%), REL-003, REL-004, REL-005 (risk 95) |
| `hold` payment readiness | DEMO-T35–T42, T44, T45 | 9/10 pass | DEMO-T45 (search ignores letter case, not business-critical) fails on the real `search` bug, which is tracked by an open Jira defect with no business waiver → REL-006 (HOLD). Jira-tracked failures are not re-run through Playwright MCP. Pass rate stays at 90% and no business-critical test fails, so no NO-GO rule fires |

Notes:
- The pass-rate threshold is 90%, so the HOLD suite must not get a second failure.
- The HOLD needs an **open** Jira defect linked to DEMO-T45 with a non-blocking priority. Medium maps to severity Major; High maps to Critical and would give NO-GO.
  - JSON export: DEMO-101 already links DEMO-T45.
  - Live Jira: label an issue with the test's TestRail key (`C90`).
- Recording a waiver for that defect, or resolving it, turns the result into GO.
- When test cases come from TestRail, import new cases first (`npm run testrail:import -- --app=demo-shop`).

## Project structure

Three areas: the utility itself, the integrations it can use, and the applications it tests. Each integration and each application lives in its own folder, so adding one doesn't touch the others.

```
platform/                      The utility
  contracts/                   Domain model + interfaces every integration implements (adapters, plugins)
  server/                      API, triage pipeline, classification, policy engine, store
    src/integrations/registry.ts   The list of integrations the platform can use
    src/applicationProfile.ts      Reads applications/<app>/application.json
  web/                         Dashboard (React + Vite)
  config/release-policy.yaml   Release policy (GO / NO-GO / HOLD rules)
  mock-data/                   Built-in mock fixtures (ADAPTER_MODE=mock)
integrations/                  One folder per tool, grouped by kind (see integrations/README.md)
  automation-results/allure/   Reads Allure results
  test-management/testrail/    TestRail adapter, local-copy fallback, import command
  test-management/zephyr/      Zephyr Scale + local JSON adapters, import command
  project-management/jira/     Jira Cloud + local JSON adapters
  revalidation/playwright-mcp/ Re-runs failures through Playwright MCP
applications/                  One folder per application under test (see applications/README.md)
  _template/                   Copy this to add an application
  demo-shop/
    application.json           Environment URLs, test management tool, project management tool
    test-cases/                Test cases (import source and local copy)
    mapping/                   Local key -> TestRail/Zephyr ID map, written by the import
    jira/                      Jira issues as JSON (offline demo)
    automation-scripts/        Playwright specs (+ support/tcmLink.ts: Allure -> test case links)
    sample-allure-results/     Ready-made uploads
    app/                       The demo shop itself (injectable bugs)
    run-upload-test.cmd  run-live-demo.mjs  run-demo.cmd
scripts/
  run-dashboard.cmd            Starts the dashboard for one application: scripts\run-dashboard.cmd <app>
  lib/launch.mjs               Shared by the launchers
docs/
```

### Adding an application
1. Copy `applications/_template` to `applications/<app>` and fill in `application.json`: the Develop and Staging URLs, the test management tool and project, and the Jira project key. Secrets stay in `.env`.
2. Put the test cases in `test-cases/test-cases.json` (or keep them only in TestRail), and run `npm run testrail:import -- --app=<app>` to import them and write `mapping/`.
3. Start it: `scripts\run-dashboard.cmd <app>` (or `npm run dashboard -- <app>`), then upload the app's Allure results.

Full checklist: [applications/README.md](applications/README.md).

### Adding a tool
Add `integrations/<kind>/<tool>/` with an adapter implementing the interface from `platform/contracts/adapters.ts`, export its `plugins`, and list it in `platform/server/src/integrations/registry.ts`. Steps: [integrations/README.md](integrations/README.md).

## Architecture

| Area | Location |
|---|---|
| Domain model | `platform/contracts/domain.ts` |
| Integration contracts / plugin registry | `platform/contracts`, `platform/server/src/integrations` |
| Fingerprinting, history, Jira correlation, re-validation | `platform/server/src/pipeline` |
| Classification providers (built-in rules; optional OpenAI/Anthropic LLM) | `platform/server/src/ai` |
| Release policy (YAML + engine) | `platform/config/release-policy.yaml`, `platform/server/src/policy` |
| SQLite store (history, assessments, waivers, artifacts) | `platform/server/src/store` |
| REST API | `platform/server/src/app.ts` |
| Dashboard (React + Vite) | `platform/web/src` |

### Key principles
- **The classifier never decides.** The classification provider (built-in rules by default, optionally an LLM) classifies failures and explains them; the release decision comes only from the versioned YAML policy. Every assessment records the policy version and hash and the classification provider/version.
- **Open defects are not auto-accepted.** A known open Jira defect blocks or holds the release until a business waiver (approver, role, justification, expiry) is recorded.
- **A green re-run is not proof.** `NOT_REPRODUCED` only lowers confidence; the original failure stays visible, and functional failures on business-critical flows still need human confirmation.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | HTTP port |
| `DB_PATH` | `platform/server/data/triage.db` | SQLite file |
| `UPLOADS_DIR` | `uploads/` next to `DB_PATH` | Allure results uploaded through the dashboard |
| `POLICY_PATH` | `platform/config/release-policy.yaml` | Release policy |
| `ADAPTER_MODE` | `mock` | `mock` or `live`; per-integration overrides below |
| `SEED_DEMO_DATA` | `true` with mock results | Seed demo history/waivers |
| `MOCK_UNAVAILABLE` | – | Simulate outages, e.g. `jira,playwright` |
| `POLL_INTERVAL_MS` | `60000` | How often to look for completed executions |
| `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_MODEL` / `LLM_BASE_URL` | – | Optional `openai` or `anthropic` provider; falls back to the built-in heuristic on error |
| `AI_API_KEY` / `AI_ENABLED` / `AI_BASE_URL` / `AI_MODEL` / `AI_TIMEOUT_MS` | – / `false` / `https://openrouter.ai/api/v1` / `nvidia/nemotron-3-ultra-550b-a55b:free` / `120000` | AI behind the **Enable AI** switch (see below) |

## Enable AI (OpenRouter, NVIDIA Nemotron)

The **Enable AI** switch at the top right turns on AI through [OpenRouter](https://openrouter.ai), by default NVIDIA's open model `nvidia/nemotron-3-ultra-550b-a55b:free` (free tier). Nothing is installed locally.

- **Jira matching by meaning.** When the word-based match finds no Jira bug for a failure, the model reads the failure and the open bugs (for new failures also the closed ones; at most 25, preferring shared words and the same component) and decides whether one is the same problem worded differently. Such matches show as *AI semantic* with the model's reason.
- **Validate using AI.** Failures whose Playwright MCP re-run gave a *different failure*, or that are *inconclusive*, get a **Validate using AI** link: the model reviews the error, the re-run and the test steps and gives a verdict, the issue and next steps. This is advice only; the classification and the release decision do not change.

Setup: create a key at https://openrouter.ai/keys and set `AI_API_KEY` in `.env`, then restart. Any OpenAI-compatible API works through `AI_BASE_URL` and `AI_MODEL`.
Failure and Jira text (test names, steps, errors, bug summaries) is sent to OpenRouter; free models may log prompts and are rate limited (a limited number of requests per minute and per day). If there is no key, the key is rejected or the limit is reached, the switch shows `!` with the reason and everything works as without AI.

## Uploading Allure results from the dashboard

Use **Upload Allure results** in the dashboard header when a run did not come from a connected CI folder:

1. Pick the `allure-results` folder written by the test run, or a .zip of it. Choose the **Environment** the tests ran on, **Develop** or **Staging**: Playwright MCP re-runs the failures on that environment's application (the dialog shows the URL). Optionally set the release and build; otherwise they come from the run's `environment.properties` and `executor.json`. Choose the **Retry count for Playwright MCP** (1, 2 or 3; default 1): each failure approved for revalidation is re-run that many times. Assessing the same upload again keeps that count. Runs from CI or the webhook use the policy's `validation.attempts`. With 1 attempt, a flaky failure can't show up as intermittent; choose 2 or 3 to detect that.
2. The upload is validated. It needs `*-result.json` files with a name and a status, and a generated HTML report is rejected with a hint. The dialog shows the test counts and warnings, such as failures without a test case link, which cannot be re-run through Playwright MCP.
3. The run is assessed like any CI run, and the dialog shows each step live: test cases → history and Jira → classification and **Playwright MCP re-runs** → release policy → **GO / NO-GO / HOLD**. **View assessment** then opens it.

**Upload-only dashboard:** double-click `applications/demo-shop/run-upload-test.cmd`, or run `npm run demo:upload`. It opens a dashboard whose only option is **Upload Allure results**. Behind it:
- **No other data:** `RESULTS_ADAPTER=uploads` means there's no CI results source and no demo data. Reports are saved in `applications/demo-shop/.upload-test/` and kept between launches, so the Assessment dropdown and the pass rate trend include earlier uploads. To start empty, set `FRESH=1` or run `clean-dashboard-data.bat`.
- **Integrations:** started with `APP=demo-shop`, so the tools and URLs come from `applications/demo-shop/application.json` and the accounts from your `.env`. If TestRail can't be reached (e.g. an expired trial), the test cases are read from the local copy `applications/demo-shop/test-cases/test-cases.json`, and TestRail shows as degraded in the report with the reason.
- **MCP re-runs:** the demo shop starts twice with `BUGS=vat,search`: **Develop** on http://develop.shop.localhost:4101 and **Staging** on http://staging.shop.localhost:4102. Each upload is re-run on the environment chosen for it. Browsers resolve `*.localhost` to this machine, so no hosts file change is needed; `SHOP_PORT_DEVELOP` / `SHOP_PORT_STAGING` move them.
- **Samples:** ready-made uploads are in `applications/demo-shop/sample-allure-results/` (`go.zip`, `no-go.zip`, `hold.zip`, `selected.zip`).

**Any other application:** `scripts\run-dashboard.cmd <app>` (or `npm run dashboard -- <app>`) starts the same upload-only dashboard for `applications/<app>`, keeping its reports in `applications/<app>/.dashboard-data/`.

Set `HEADED=0` for headless MCP re-runs. If another dashboard is running on the same port, the script stops and asks you to close it first.

Uploads work with any `RESULTS_ADAPTER` setting (`mock`, `live` or `uploads`), and are kept under `UPLOADS_DIR`. Re-runs through Playwright MCP need the same setup as CI runs: `REVALIDATION_ADAPTER=live`, the failing tests' test cases in the TCM tool, and the application URL of each environment:
- `PLAYWRIGHT_BASE_URL_DEVELOP` must contain `dev` or `develop` (e.g. `https://dev.myapp.com`), and `PLAYWRIGHT_BASE_URL_STAGING` must contain `staging`.
- Relative steps such as `Navigate to /login` open the chosen environment's URL. A step's full URL must contain the same keyword, otherwise that failure is not re-run and is marked Inconclusive with the reason. For another service of the environment, write `{environment}` in the URL, e.g. `Navigate to https://api.{environment}.myapp.com/health`.
- Runs whose environment is neither Develop nor Staging (e.g. from a CI folder) use `PLAYWRIGHT_BASE_URL`, without the keyword check.

## API

| Method | Path | Description |
|---|---|---|
| GET | `/api/executions` | Allure executions and whether they are assessed |
| GET | `/api/assessments` · `/api/assessments/latest` · `/api/assessments/:id` | Assessments |
| POST | `/api/assessments` `{executionId}` | Run / re-run an assessment |
| POST | `/api/webhooks/execution-completed` `{executionId}` | CI hook when a run completes |
| POST | `/api/uploads` `{release?, environment?, build?}` | Start an Allure results upload → `{uploadId}` |
| PUT | `/api/uploads/:uploadId/files/:name` | Send one result file, or a .zip of the allure-results folder (raw body, ≤ 50 MB each) |
| POST | `/api/uploads/:uploadId/complete` | Validate the upload, publish it as an execution and start its assessment → `{executionId, validation}` (400 with hints when rejected) |
| GET | `/api/executions/:executionId/progress` | Live assessment progress per step (results, test cases, Jira, triage + Playwright MCP, decision) |
| GET / POST | `/api/waivers` | List / record business waivers |
| GET | `/api/policy` | Active release policy |
| GET | `/api/artifacts/:id` | Screenshots, logs, traces |

## Live integrations

Each integration can be switched independently (`mock` | `live`), so you can connect Jira first and keep the rest mocked. Copy `.env.example` to `.env` (git-ignored); the server and `npm run demo:live` load it on start, and variables already set in the shell win (`ENV_FILE` points to another file).

Example: live Jira, everything else unchanged (also applies to `npm run demo:live`):
```
DEFECTS_ADAPTER=live
JIRA_BASE_URL=https://yourco.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=<Atlassian API token>
JIRA_PROJECT_KEYS=SCRUM
```
The startup log then shows `defects=jira-cloud`.

Using **TestRail** for test cases instead of Zephyr:
```
TESTRAIL_URL=https://yourco.testrail.io
TESTRAIL_USER=you@example.com
TESTRAIL_API_KEY=<TestRail → My Settings → API Keys>   # also tick Administration → Site Settings → API → Enable API
TESTRAIL_PROJECT=Failure Triage Project                # name or id; created if missing
npm run testrail:import -- --app=demo-shop --dry-run
npm run testrail:import -- --app=demo-shop   # creates the 14 cases (separated steps) under section "Failure Triage Demo" / <component>
TCM_ADAPTER=testrail
```
Keys are TestRail case IDs (`C123`). Component, business-critical, revalidation and script path are written as lines in the case's Preconditions (`Component: …`, `Business critical: yes`, `Playwright revalidation: approved`, `Automation script: …`), so no TestRail custom fields are needed; cases created by hand without them still load. The import writes `applications/demo-shop/mapping/testrail-key-map.json`; with `TCM_ADAPTER=testrail` the Playwright specs report the TestRail IDs and link to the case. To link a Jira bug directly to a case, add the case ID (e.g. `C51`) as a label or in the summary; with `TCM_ADAPTER=testrail` the Jira adapter looks for `C\d+` keys.

Importing the demo test cases into your Zephyr Scale project (one-time, safe to re-run: cases whose name already exists are skipped):
```
ZEPHYR_API_TOKEN=<Zephyr Scale API access token: Jira → your avatar → Zephyr API keys>
ZEPHYR_PROJECT_KEY=SCRUM          # defaults to the first JIRA_PROJECT_KEYS entry
npm run zephyr:import -- --app=demo-shop --dry-run   # shows what would be created
npm run zephyr:import -- --app=demo-shop             # creates the 14 cases (with steps) in folder "Failure Triage Demo"
```
Component, business-critical and revalidation flags are stored as labels and the script path as an `Automation script:` line in the objective, so no Zephyr custom fields are needed. The import writes `integrations/test-management/zephyr/mapping/zephyr-key-map.json` (local key → Zephyr key, e.g. `DEMO-T1` → `SCRUM-T1`); with `TCM_ADAPTER=live` the Playwright specs report the Zephyr keys, so the platform reads the cases from Zephyr. Jira bugs should reference the Zephyr keys (e.g. label `SCRUM-T4`) to be linked directly.

| Integration | Switch | Live settings |
|---|---|---|
| Allure results (CI `allure-results` dirs) | `RESULTS_ADAPTER` | `ALLURE_RESULTS_DIR`: one sub-directory per execution. Release/environment from `environment.properties` (`RELEASE`, `ENVIRONMENT`), build/CI link from `executor.json`. Retries collapse to the last attempt. A run is assessed once `executor.json` exists or no file changed for `ALLURE_SETTLE_MS` (default 60000). |
| Zephyr Scale Cloud (API v2) | `TCM_ADAPTER` | `ZEPHYR_API_TOKEN`, optional `ZEPHYR_BASE_URL` (EU: `https://eu.api.zephyrscale.smartbear.com/v2`), `ZEPHYR_PROJECT_KEY` for the import. Custom fields/labels: `Automation Script`, `Business Critical` / `business-critical`, `Playwright Revalidation` / `playwright-revalidation`, `Component`. |
| TestRail (API v2) | `TCM_ADAPTER=testrail` | `TESTRAIL_URL`, `TESTRAIL_USER`, `TESTRAIL_API_KEY`; `TESTRAIL_PROJECT` / optional `TESTRAIL_SUITE_ID` for the import. Optional `TESTRAIL_FALLBACK_CASES`: a local test-cases.json (TestRail IDs from `TESTRAIL_KEY_MAP_FILE`) used while TestRail is unavailable. |
| Jira Cloud (REST v3) | `DEFECTS_ADAPTER` | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEYS`, optional `JIRA_SEVERITY_FIELD` (e.g. `customfield_10050`, otherwise severity is derived from priority) and `JIRA_BUG_ISSUE_TYPES`. Test case keys in labels/summary become direct links. |
| Playwright MCP | `REVALIDATION_ADAPTER` | `PLAYWRIGHT_BASE_URL_DEVELOP` / `PLAYWRIGHT_BASE_URL_STAGING` (app under test per environment; `PLAYWRIGHT_BASE_URL` for other environments). `PLAYWRIGHT_MCP_URL` for a running server (Streamable HTTP); otherwise `@playwright/mcp` is spawned headless per attempt (`PLAYWRIGHT_MCP_EXECUTABLE_PATH` to pick a browser). |

### Re-validation step format
Only Zephyr test cases approved for re-validation are re-run, and their steps must use this grammar. A step outside it makes the attempt **inconclusive**; the platform never guesses.

```
Navigate to /login                      Click button "Sign in"      Click {getByTestId("checkout")}
Enter "qa@shop.io" into "Email"         Fill "Password" with "x"    Select "EUR" from "Currency"
Press Enter                             Wait 2 seconds              Verify text "Welcome back" is visible
```
Every quoted string in a step's *expected result* is asserted as visible text. The real-browser test runs with `PLAYWRIGHT_MCP_E2E=1 npm test -w @rtp/server`.
