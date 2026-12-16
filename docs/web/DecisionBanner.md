# File: `failure-triage-dashboard/web/src/components/DecisionBanner.tsx`

**What it is:** The big colored verdict at the top: **GO** (green),
**HOLD** (amber), **NO-GO** (red), plus the risk score, the one-line
explanation, pass rate and counts.

**Why it exists:** A C-level reader should get the answer in one glance —
this is that glance.

**Final outcome pie (top right, `FinalOutcomePie.tsx`):** a donut of every
test case in the run, each counted once: passed in automation, passed in
Playwright MCP, manually verified and passed, waived off (approved business
waiver on an existing Jira bug), pending review, and skipped (only when there
are any). A failure takes the first group that applies, in that order. The
legend shows each count and percentage; hover a slice or a legend row for its
test case IDs. The PDF report shows the same chart, under the decision badge,
with the IDs printed in the legend. The counts come from
`contracts/finalOutcome.ts`.

The decision explanation is collapsed by default (click "Decision
explanation" to expand it). The banner no longer shows the "x/y release
criteria passed · Policy … · Executed …" line.

Key release blockers and Outstanding validation / approvals show one line
per reason with the IDs it applies to; hover an ID for the test case name
(or the Jira summary, which also links to Jira). Assessments saved before
the grouping show their old lines until they are re-evaluated.
