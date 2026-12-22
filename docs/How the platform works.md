# How the AI-Powered Automation Failure Triage & Release Decision Platform works

This document covers two things:

1. How the platform decides why a test failed.
2. The overall workflow, from an automation run to a GO / HOLD / NO-GO release decision.

---

## 1. How a failure is classified

Each failed test is classified in four steps. The main decision is made by a **rule engine**, not by AI (`server/src/ai/heuristicProvider.ts`).

### Step 1: Is it already a known Jira bug?

If the failure matches an open Jira issue, it is a **known open defect** and the steps below are skipped. The issue's labels give its type:

| Jira label | Classified as |
|---|---|
| `automation` | Automation issue |
| `environment` | Environment issue |
| anything else | Genuine defect |

### Step 2: Pattern matching on the error message and stack trace

Every rule whose pattern appears in the error adds its weight to that category. The category with the highest total wins.

| Category | What it looks for | Weight |
|---|---|---|
| **Environment issue** | `ECONNREFUSED`, `ECONNRESET`, `ENOTFOUND`, `ETIMEDOUT`, DNS errors, `socket hang up`, 502 / 503 / 504, Bad Gateway, Service Unavailable, expired certificate, database connection or connection pool errors | 1.0 |
| **Genuine defect** | The element was found but showed a different value (`Received: "…"`) | 1.0 |
| | Failed assertions (`toBe`, `toHaveText`, `toHaveCount`, `toHaveURL` …), `AssertionError`, HTTP 500, unhandled exception, "Payment failed" | 0.6 |
| **Automation script issue** | `TypeError: Cannot read property`, `ReferenceError`, `is not a function`, `is not defined`, invalid selector, strict mode violation | 0.9 |
| | Extra weight when the top stack frame is in `/pages/`, `/page-objects/`, `/helpers/` or `/support/` | +0.3 |
| **Timing / sync issue** | The assertion caught a loading state, e.g. `Received: "Loading…"` or "please wait" | 1.0 |
| | `TimeoutError`, `Timeout …ms exceeded`, `waiting for locator`, element not stable / visible / attached, detached from DOM | 0.8 |
| **Flaky** | The same test was classified as flaky in earlier runs | 0.7 |
| **Test data issue** | "test data", fixture, seed data, `already exists`, `duplicate key`, "not found in catalog / inventory / database", account locked, `409 Conflict`, `SKU-TEST` | 0.9 |
| **Inconclusive** | No pattern matched | n/a |

Confidence = 0.45 + 0.5 × (winning score ÷ total score).

### Step 3: Playwright MCP re-run (can change the category)

New failures without a Jira bug are re-run **3 times**.

| Re-run result | Effect |
|---|---|
| Fails the same way every time | Flaky, Inconclusive or Timing becomes a **genuine defect**. Other categories stay, with higher confidence. |
| Sometimes passes, sometimes fails | Becomes **Flaky**. A genuine defect stays one, noted as a possible race condition. |
| Passes every time | A genuine defect becomes **Inconclusive** and needs a manual check, because one passing re-run doesn't prove the bug is gone. Environment, Timing and Flaky are confirmed. |
| Fails with a different error | **Inconclusive**. A test data issue stays **Test data**: the re-run used the same data and did not pass. |
| Re-run could not complete | **Inconclusive**. Environment and test data issues keep their category. |

The same outage worded differently counts as "fails the same way": for example `connect ECONNREFUSED 127.0.0.1:4199` from the script and `net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/health` from the browser re-run (same kind of failure, same host and port). The environment issue is then confirmed.

### Step 4: Groups shown on the dashboard

| Dashboard group | Made up of |
|---|---|
| Genuine defect | Application defect, no Jira bug, not yet manually verified |
| Automation / flaky / timing | Automation script + Timing / sync + Flaky |
| Environment issue | Environment. Not verified by hand: the Playwright MCP re-run checks it (passes once the environment is back). If it is still failing, "Report bug in Jira" raises it for the team that owns the environment (label `environment`) |
| Test data issue | Test data |
| Inconclusive | Inconclusive |

### Where AI is used

NVIDIA Nemotron (through OpenRouter, behind the **Enable AI** switch) does **not** make the classification. It is used in two places:

- **Jira matching (Step 1):** it finds existing open or closed Jira bugs that describe the same problem in different words.
- **"Validate using AI":** on Inconclusive and Different-failure rows, it gives advice on the likely cause and next step. The advice does not change the category.

### Limitation

The rules are fixed keyword patterns. That makes every result easy to explain, but they only recognise wording they know. A new kind of error, for example a 404 page or an unfamiliar message, is classified as **Inconclusive**. Patterns and weights can be extended for errors the team sees often.

---

## 2. Workflow: from automation run to release decision

![Platform workflow diagram](Platform%20workflow%20diagram.png)

### Stages

1. **Read and enrich**
   - Failed and broken tests are read from the Allure results (upload or CI run), and the integrations are checked.
   - Test case details come from TestRail / Zephyr Scale.
   - Each failure gets a fingerprint that is compared with earlier runs.
2. **Match to Jira.** A failure is a **known open defect** if it matches an open Jira bug: one it was linked to in an earlier run, one linked to the same test case, or one with similar wording. With AI on, Nemotron also finds bugs that mean the same thing in different words.
   - **Known open defect:** its category comes from the Jira labels and it is not re-run. It needs a business decision: waiver **Yes**, or **No** (must be fixed).
   - **New failure:** it goes to classification.
3. **Classify new failures.** The rule engine makes a first guess, and the Playwright MCP re-runs confirm or change it. Each failure ends in one of five categories: Genuine defect, Automation / flaky / timing, Environment, Test data or Inconclusive.
4. **Decide.** The release policy engine applies 12 rules (REL-001 to REL-012), including pass rate, risk score, defects, validation and waivers. It gives **GO / HOLD / NO-GO**, with an explanation, the key blockers and what is still outstanding.
5. **Report.** The dashboard and the PDF report show the decision, the explanation and the failures table.
6. **Review.**
   - Rows that need action are marked **⏳ Review pending**.
   - Taking an action marks the row **✓ Reviewed**. The actions are: report or reopen a bug (environment issues included), add a Jira comment, waiver Yes / No, verify by hand (not for environment issues), or "Validate using AI" (advice only).
   - **Scripts to Fix Report** lists the automation scripts to fix (locators, waits, changed functionality, script errors, test data, flaky), from this run and earlier runs. It downloads as PDF, and **Create Jira ticket** raises one ticket with every script and its suggested fix (label `automation-script-fix`; such tickets are never matched to failures as their defect).
   - Bugs, reopens and comments are written to Jira Cloud.
   - Every action re-applies the policy straight away, without re-running the tests.

### How the release decision is reached

| Decision | When |
|---|---|
| **NO-GO** | Any NO-GO rule fails: pass rate below the minimum, a new high-impact defect, a business-critical test failing, risk over the threshold, a reproduced defect not reported in Jira, a different failure on re-run not verified by hand, or a waiver declined. |
| **HOLD** | Only HOLD rules fail: an open defect without a waiver decision, validation not complete, integration data missing, or too little evidence for a business-critical failure. |
| **GO** | All 12 rules pass. |
