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

**Unreported bugs (REL-010, NO-GO):** a new application defect that
Playwright MCP reproduced and nobody has reported yet (the "Report bug in
Jira" rows) makes the release NO-GO, whatever the test's priority. Without
this, a normal-priority failure could still be GO at 90% pass rate and low
risk, because REL-003 only covers business-critical and High/Critical tests.

**Different failure on re-run (REL-011, NO-GO):** a new failure without
Jira whose Playwright MCP re-run failed with a different error ("Different
failure" in the Re-validation column) makes the release NO-GO until someone
marks it as manually verified, whatever the test's priority.

**Known open defects without a waiver (REL-002 and REL-006, HOLD):** an
open Jira defect that has no business waiver holds the release, whatever its
severity. REL-002 covers blocking defects (Blocker/Critical or Highest
priority), REL-006 covers the others. REL-004 (business-critical
functionality) leaves out failures tracked by an open Jira defect, so a
known defect on a business-critical test is HOLD, not NO-GO. The pass rate
(REL-001) and the risk score (REL-005) can still make it NO-GO, because
unwaived failures count as failed.

**Outstanding validation / approvals** lists the HOLD-rule findings plus
every open blocking defect without a waiver ("needs a business waiver or a
fix").

**Crucially:** no AI output overrides this. The AI advises; the rulebook
decides. Every criterion links to the evidence it used so the decision is
explainable and auditable.

**Grouped summary:** Key release blockers and Outstanding validation /
approvals list one line per reason, with the test case (or Jira) IDs it
applies to, e.g. "Different failure on Playwright MCP re-run, not manually
verified: C56, C57". Each failure is listed once (the first rule in policy
order wins). The test case names and defect summaries are not written in
the line; they are stored in `blockerGroups` / `outstandingGroups` and the
dashboard shows them when you hover an ID (Jira IDs link to the issue).
Rules without test cases give a short line ("Pass rate 84.8% vs. required
90%", "Risk score 100 vs. maximum 60"). Each rule's full evidence stays in
the criteria (PDF report).
