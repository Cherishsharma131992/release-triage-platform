# Integrations

Every external tool the platform talks to, one folder per tool, grouped by what it's for:

| Folder | Kind (`IntegrationKind`) | Interface in `platform/contracts/adapters.ts` | Selected by |
|---|---|---|---|
| `automation-results/` | `results` | `AutomationResultsAdapter` | `RESULTS_ADAPTER` |
| `test-management/` | `testCases` | `TestCaseManagementAdapter` | `TCM_ADAPTER`, or `testManagement.tool` in an application profile |
| `project-management/` | `defects` | `DefectTrackerAdapter` | `DEFECTS_ADAPTER`, or `projectManagement.tool` in an application profile |
| `revalidation/` | `revalidation` | `RevalidationAdapter` | `REVALIDATION_ADAPTER` |

Current tools:

| Tool | Folder | Mode(s) |
|---|---|---|
| Allure | `automation-results/allure` | `live` (a CI results folder); uploads are handled by the platform |
| TestRail | `test-management/testrail` | `testrail` (with the local-copy fallback) |
| Zephyr Scale | `test-management/zephyr` | `live`, and `file` (a local test-cases.json) |
| Jira Cloud | `project-management/jira` | `live`, and `file` (a local issues JSON) |
| Playwright MCP | `revalidation/playwright-mcp` | `live` |

Every kind also has a built-in `mock` mode (`platform/mock-data`).

## Adding a tool

Example: Xray for test cases.

1. **Create the folder:** `integrations/test-management/xray/`.
2. **Write the adapter** (`xray.ts`): a class implementing `TestCaseManagementAdapter`, i.e. `name`, `healthCheck()` and `getTestCases(keys)`. It returns test cases in the platform's `TestCase` shape (`platform/contracts/domain.ts`), with steps in the step format Playwright MCP can run. Read its settings (URL, user, token) from `env` in a `xrayConfigFromEnv(env)` function; secrets go in `.env`.
3. **Export its plugins** (`index.ts`):
   ```ts
   import type { IntegrationPlugin } from '../../../platform/contracts/plugins';
   import { XrayAdapter, xrayConfigFromEnv } from './xray';

   export const plugins: IntegrationPlugin[] = [
     { kind: 'testCases', mode: 'xray', create: (env) => new XrayAdapter(xrayConfigFromEnv(env)) },
   ];
   ```
4. **Register it** in `platform/server/src/integrations/registry.ts`: import `plugins as xray` and add `...xray` to `PLUGINS`.
5. **Test it** in `integrations/test-management/xray/test/*.test.ts`. `npm test` picks up every `integrations/**/test/*.test.ts`; `platform/contracts/testing/fakeFetch.ts` fakes HTTP.
6. **Use it:** in an application's `application.json`, set `"testManagement": { "tool": "xray", ... }`, or set `TCM_ADAPTER=xray`. The tool name is the plugin's `mode`, so the profile loader needs no change.

**Optional:** an import command (`importCli.ts`, like TestRail's) that reads `TESTCASES_FILE` and writes the key map to the path in the profile, plus an `npm run xray:import` script in `platform/server/package.json` and the root `package.json`.

Rules that keep the integrations independent:
- An integration imports only from `platform/contracts` (plus `platform/mock-data` for a mock version, and `platform/server/src/loadEnv` for a command-line tool), never from another integration or from the platform server's internals.
- Nothing application-specific goes in an integration folder: test case files, key maps and project names belong in `applications/<app>/`.
