# Sample Allure results for the upload feature

Real Allure results from the three demo-shop release-decision suites, ready to upload with **Upload Allure results** on the dashboard. Each suite comes as a `.zip` (use **Choose .zip…**) and as an unzipped `<suite>/allure-results` folder (use **Choose folder…**).

| Sample | Suite / shop bug | Tests | Expected decision | Why |
|---|---|---|---|---|
| `go.zip` | `go` / none | 10/10 pass | **GO** | Every release rule passes |
| `no-go.zip` | `no-go` / `vat` | 8/10 pass | **NO-GO** | 2 business-critical German VAT failures (C76, C77), reproduced by Playwright MCP; pass rate 80% |
| `hold.zip` | `hold` / `search` | 9/10 pass | **HOLD** | C90 fails on case-sensitive search, tracked by an open, unwaived Jira defect (REL-006) |

Release `1.0.0`, environment `local-demo`, builds `sample-go`, `sample-no-go` and `sample-hold` (from `environment.properties`).

## What the results expect from the dashboard

- **Test cases:** the results link to the **TestRail** keys C60–C90 (`npm run testrail:import`), so run the dashboard with `TCM_ADAPTER=testrail`. With other TCM settings, failures aren't matched to test cases: MCP can't re-run them, and HOLD can become GO.
- **HOLD:** needs an open Jira defect labelled `C90` with priority Medium (SCRUM-7 in live Jira).
- **NO-GO:** gives NO-GO either way. With live Playwright MCP against a shop running `BUGS=vat`, the failures are also re-run and reproduced. Without it, the 80% pass rate alone blocks the release.
- **GO:** works with any setup.

## Regenerate

```powershell
cd applications\demo-shop
$env:BUGS = "vat"; $env:SHOP_PORT = "4100"; node app/server.mjs        # in another terminal; bug as in the table
$env:SUITE = "no-go"; $env:HEADED = "0"; $env:TCM_ADAPTER = "testrail"; $env:DEMO_BUILD = "sample-no-go"
$env:ALLURE_RUN_DIR = "sample-allure-results\no-go\allure-results"
Remove-Item -Recurse -Force $env:ALLURE_RUN_DIR -ErrorAction SilentlyContinue
npx.cmd playwright test
Compress-Archive -Path sample-allure-results\no-go\allure-results -DestinationPath sample-allure-results\no-go.zip -Force
```
