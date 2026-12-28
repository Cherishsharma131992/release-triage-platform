# Demo shop: automated test cases

45 automated Playwright test cases. Each test is linked to its test case with `zephyr('DEMO-T…')` in the spec;
`test-case-management/testrail/mapping/testrail-key-map.json` maps the DEMO-T keys to TestRail ids.

"Expected result" assumes the demo shop runs with the injected `vat` and `search` bugs
(as `e2e:random`, `e2e:tests` and `demo:live` start it). The GO / NO-GO / HOLD suites each run against
their own shop build (no bugs / `vat` / `search`), which gives the same results for those suites.

## Running them

From the repo root:

| Command | What runs |
|---|---|
| `npm.cmd run e2e:tests -- C54,C56,C57` | exactly these test cases (TestRail ids or DEMO-T keys), then the dashboard |
| `npm.cmd run e2e:random -- -Pool all` | a random 5–8 of all 45, then the dashboard (`-Min`/`-Max` change the count; `-Pool regression`, `go`, `no-go` or `hold` narrows it) |
| `npm.cmd run demo:live` | the 14 regression tests, then the dashboard |
| `npm.cmd run demo:go` / `demo:no-go` / `demo:hold` | one release-decision suite, then the dashboard |
| `npm.cmd run e2e:all` | all 45 with Playwright only (needs a shop on port 4100) |

"Then the dashboard" means: failures are triaged, re-run through Playwright MCP, and the dashboard opens with GO / NO-GO / HOLD.

## Regression (15): `automation-scripts/*.spec.ts`

| TestRail | Key | Test case | Spec | Expected result |
|---|---|---|---|---|
| C46 | DEMO-T1 | Sign in with valid credentials | auth | passes |
| C47 | DEMO-T2 | Sign in rejects a wrong password | auth | passes |
| C48 | DEMO-T3 | Product catalog lists all products | catalog | passes |
| C49 | DEMO-T4 | Product search is case-insensitive | catalog | **fails**: search bug (known Jira defect DEMO-101, not re-run through MCP) |
| C50 | DEMO-T5 | Add a product to the cart | cart | passes |
| C51 | DEMO-T6 | Checkout applies 19% German VAT | checkout | **fails**: VAT bug (fails again on MCP re-run) |
| C52 | DEMO-T7 | Checkout applies 20% French VAT | checkout | passes |
| C53 | DEMO-T8 | Placing an order shows confirmation | checkout | passes |
| C54 | DEMO-T9 | Home page shows recommendations | home | **fails**: timing; the test waits 0.8 s but recommendations load in 2–4 s. **Passes on MCP re-run** |
| C55 | DEMO-T10 | Product cards show formatted prices | catalog | passes |
| C56 | DEMO-T11 | Inventory service is healthy | api | **fails**: no inventory service on port 4199 (fails again on MCP re-run, at `http://inventory.{environment}.shop.localhost:4199/health`) |
| C57 | DEMO-T12 | Loyalty customer can sign in | auth | **fails**: test data missing (fails again on MCP re-run) |
| C58 | DEMO-T13 | Home page loads | home | passes |
| C59 | DEMO-T14 | Empty cart shows empty state | cart | passes |
| C91 | DEMO-T46 | Add Office Chair to the cart | cart | **fails**: script bug, the locator `/to cart/` matches all four "Add … to cart" buttons (strict mode violation). **Passes on MCP re-run** (the test case steps click the right button); listed under Locator issues in the Scripts to Fix Report |

## GO suite (10): `automation-scripts/suites/go/release-smoke.spec.ts`

All pass, so the decision is **GO**.

| TestRail | Key | Test case | Expected result |
|---|---|---|---|
| C60 | DEMO-T15 | Smoke: home page shows the shop tagline | passes |
| C61 | DEMO-T16 | Smoke: navigation opens the product catalog | passes |
| C62 | DEMO-T17 | Smoke: registered customer reaches the account page | passes |
| C63 | DEMO-T18 | Smoke: sign in rejects an unknown account | passes |
| C64 | DEMO-T19 | Smoke: search with matching case finds both desks | passes |
| C65 | DEMO-T20 | Smoke: search without matches shows the empty state | passes |
| C66 | DEMO-T21 | Smoke: add Office Chair to the cart | passes |
| C67 | DEMO-T22 | Smoke: cart subtotal for Monitor Arm | passes |
| C68 | DEMO-T23 | Smoke: checkout applies no VAT for United States | passes |
| C69 | DEMO-T24 | Smoke: placing an order is confirmed | passes |

## NO-GO suite (10): `automation-scripts/suites/no-go/checkout-regression.spec.ts`

Two fail on the German VAT bug and reproduce on MCP re-run, so the decision is **NO-GO**.

| TestRail | Key | Test case | Expected result |
|---|---|---|---|
| C70 | DEMO-T25 | Checkout regression: customer signs in before checkout | passes |
| C71 | DEMO-T26 | Checkout regression: Standing Desk price is listed | passes |
| C72 | DEMO-T27 | Checkout regression: add Standing Desk to the cart | passes |
| C73 | DEMO-T28 | Checkout regression: cart subtotal for two products | passes |
| C74 | DEMO-T29 | Checkout regression: French VAT on Office Chair | passes |
| C75 | DEMO-T30 | Checkout regression: no VAT for United States orders | passes |
| C76 | DEMO-T31 | Checkout regression: German VAT on Office Chair | **fails**: VAT bug |
| C77 | DEMO-T32 | Checkout regression: German VAT on a multi-item cart | **fails**: VAT bug |
| C78 | DEMO-T33 | Checkout regression: order confirmation after payment | passes |
| C79 | DEMO-T34 | Checkout regression: empty cart cannot be ordered | passes |

## HOLD suite (10): `automation-scripts/suites/hold/payment-readiness.spec.ts`

One fails on the search bug, which matches an open, unwaived Jira defect (DEMO-101), so the decision is **HOLD**.

| TestRail | Key | Test case | Expected result |
|---|---|---|---|
| C80 | DEMO-T35 | Payment readiness: sign in with valid credentials | passes |
| C81 | DEMO-T36 | Payment readiness: wrong password is rejected | passes |
| C82 | DEMO-T37 | Payment readiness: catalog lists all four products | passes |
| C83 | DEMO-T38 | Payment readiness: Desk Lamp price is formatted | passes |
| C84 | DEMO-T39 | Payment readiness: add Monitor Arm to the cart | passes |
| C85 | DEMO-T40 | Payment readiness: cart lists the added product | passes |
| C86 | DEMO-T41 | Payment readiness: French VAT on Standing Desk | passes |
| C87 | DEMO-T42 | Payment readiness: Standing Desk ships to United States without VAT | passes |
| C89 | DEMO-T44 | Payment readiness: empty cart shows the empty state | passes |
| C90 | DEMO-T45 | Payment readiness: product search ignores letter case | **fails**: search bug (known Jira defect DEMO-101) |

DEMO-T43 / C88 was removed and replaced by DEMO-T45 / C90; C88 may still exist in TestRail as an unused case.
