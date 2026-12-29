# Sample Allure results for the upload feature

Real Allure results from the three demo-shop release-decision suites, ready to upload with **Upload Allure results** on the dashboard. Each suite comes as a `.zip` (use **Choose .zip…**) and as an unzipped `<suite>/allure-results` folder (use **Choose folder…**).

| Sample | Suite / shop bug | Tests | Expected decision | Why |
|---|---|---|---|---|
| `go.zip` | `go` / none | 10/10 pass | **GO** | Every release rule passes |
| `no-go.zip` | `no-go` / `vat` | 8/10 pass | **NO-GO** | 2 business-critical German VAT failures (C76, C77), reproduced by Playwright MCP; pass rate 80% |
| `hold.zip` | `hold` / `search` | 9/10 pass | **HOLD** | C90 fails on case-sensitive search, tracked by an open, unwaived Jira defect (REL-006) |
| `selected.zip` | selected tests C49, C51, C54, C56, C57, C91 | 0/6 pass | **NO-GO**, then **GO** after waivers and manual verification | Every kind of failure in one run: two known Jira defects (C49, C51), a timing failure that passes on the Playwright MCP re-run (C54), an unreachable service (C56), missing test data (C57) and a wrong locator in the script (C91) |

Release `1.0.0`, environment `local-demo`, builds `sample-go`, `sample-no-go`, `sample-hold` and `sample-selected` (from `environment.properties`).

## What the results expect from the dashboard

- **Test cases:** the results link to the **TestRail** keys C60–C90 (`npm run testrail:import -- --app=demo-shop`), so run the dashboard with `TCM_ADAPTER=testrail` (run-upload-test does this through `applications/demo-shop/application.json`). With other TCM settings, failures aren't matched to test cases: MCP can't re-run them, and HOLD can become GO.
- **HOLD:** needs an open Jira defect labelled `C90` with priority Medium (SCRUM-7 in live Jira). Without that defect, Playwright MCP reproduces the bug, the row offers "Report bug in Jira" and REL-010 makes it NO-GO until the bug is reported; after that it is HOLD until the bug is waived (REL-006).
- **NO-GO:** gives NO-GO either way. With live Playwright MCP against a shop running `BUGS=vat`, the failures are also re-run and reproduced. Without it, the 80% pass rate alone blocks the release.
- **GO:** works with any setup.
- **selected:** recorded from a live demo run of the five tests. What each test needs:

  | Test case | Failure | Dashboard result (as in the recorded run) |
  |---|---|---|
  | C49 Product search is case-insensitive | heading "Desk Lamp" not visible | Known open defect, Jira label `C49` (SCRUM-5, Major) |
  | C51 Checkout applies 19% German VAT | `#vat` text not as expected | Known open defect, Jira label `C51` (SCRUM-17, Blocker): blocks the release until waived |
  | C54 Home page shows recommendations | `#recs` text not as expected | New, timing; passes on the Playwright MCP re-run, so counted as passed |
  | C56 Inventory service is healthy | `ECONNREFUSED 127.0.0.1:4199` | New, **environment issue**: the Playwright MCP re-run hits the same refused connection (`net::ERR_CONNECTION_REFUSED`), so it counts as reproduced. Environment issues can't be verified manually: use **Report bug in Jira** (it gets the `environment` label), then decide on its waiver |
  | C57 Loyalty customer can sign in | loyalty account missing from seed data | New, **test data issue**: the re-run with the same account also fails (at "Welcome back"), so the category stays; the re-run still counts as a different failure, so use the **Manually verified** toggle. Listed under Test data in the **Scripts to Fix Report** |
  | C91 Add Office Chair to the cart | `strict mode violation`: locator `/to cart/` resolved to 4 buttons | New, automation script issue; the Playwright MCP re-run follows the test case steps and passes. Listed under **Locator issues** in the **Scripts to Fix Report** (fix: `getByRole('button', { name: 'Add Office Chair to cart' })`). Added to the recorded run later, from a separate run of that one test |

  Uploaded fresh, the run is **NO-GO** (unwaived blocker SCRUM-17, low pass rate). Record waivers for SCRUM-5 and SCRUM-17, report C56's environment issue in Jira and record a waiver for it, and switch on **Manually verified** for C57: it becomes **GO** at a 100% pass rate. Waivers are stored per release, so waivers already recorded for release 1.0.0 apply straight away. Without those Jira issues, C49 and C51 stay "new, no Jira". The Playwright MCP results depend on the shop you re-run against.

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
