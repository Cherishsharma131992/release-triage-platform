# File: `failure-triage-dashboard/server/src/ai/heuristicProvider.ts`

**What it is:** The default brain — no API key, no internet needed. It's a
carefully ordered set of explainable rules, e.g.:

- a Jira defect already matches → known defect
- error mentions timeouts/loading → timing issue
- 500s/connection refused → environment problem
- "no such test data" → missing test data
- reproduced on every re-run → escalate toward a real application defect
- same failure seen across many past builds → recurring/flaky pattern

Every answer comes back with confidence, the rules that fired ("signals"),
and a recommended action — so it's auditable, not a black box.

**Why it exists:** Devin has no app-callable LLM, so this is the guaranteed
baseline brain; the optional LLM only refines it.

**Decision explanation (`explainDecision`) is kept crisp:** one line with
the decision, release, tests, pass rate (and automation-run pass rate) and
risk; when criteria failed, how many and with which outcome (details are in
Key release blockers and Outstanding validation / approvals); and the
non-zero failure-triage counts. It does not repeat "all criteria passed",
the policy name, blockers, outstanding approvals or waivers. Those
paragraphs in saved explanations are hidden too (`explanationParagraphs`).
