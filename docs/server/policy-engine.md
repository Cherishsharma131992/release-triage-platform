# File: `failure-triage-dashboard/server/src/policy/engine.ts`

**What it is:** The judge. It evaluates every rule in the release policy
against the finished assessment: pass rate, business-critical failures,
unresolved critical defects, unknown/unclassified failures, missing waivers,
integration health, etc. Each check produces pass/fail + evidence, the
results roll up into a **risk score**, and the outcome is **GO / NO_GO /
HOLD**.

**Pass rate:** by default the engine judges the pass rate after the
Playwright MCP re-runs: a failure that passed on its re-run (not reproduced)
counts as passed; reproduced, intermittent and not re-run failures stay
failed. The decision records which pass rate it used
(`passRate`, `passRateBasis`). Set `thresholds.passRateBasis:
automation-run` in the policy to judge the raw automation run instead.

**Crucially:** no AI output overrides this. The AI advises; the rulebook
decides. Every criterion links to the evidence it used so the decision is
explainable and auditable.
