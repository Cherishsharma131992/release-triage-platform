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
Failures whose defect has an approved business waiver also count as passed
(`waivedFailuresCountAsPassed`); the decision records how many
(`waivedCountedAsPassed`).

**Manual verification:** a new failure without Jira that a person marked as
manually verified on the dashboard (`manualVerification` on the failure)
counts as passed in the pass rate (`manuallyVerifiedCountedAsPassed`), has
no release impact or risk, and is left out of the new-defect,
business-critical, validation-complete and evidence rules. Marking or
unmarking re-applies the policy to the stored assessment (no re-run); a new
assessment of the same execution keeps the mark when the failure's error
signature is unchanged.

**Unreported bugs (REL-010, HOLD):** a new application defect that
Playwright MCP reproduced and nobody has reported yet (the "Report bug in
Jira" rows) holds the release, whatever the test's priority. Without this, a
normal-priority failure could still be GO at 90% pass rate and low risk,
because REL-003 only covers business-critical and High/Critical tests.
Once reported, the bug is a known open defect, and REL-006 keeps the HOLD
until it has a business waiver.

**Outstanding validation / approvals** lists the HOLD-rule findings plus
every open blocking defect without a waiver ("needs a business waiver or a
fix"); such a defect is also listed as a release blocker.

**Crucially:** no AI output overrides this. The AI advises; the rulebook
decides. Every criterion links to the evidence it used so the decision is
explainable and auditable.
