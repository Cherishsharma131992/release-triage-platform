# File: `failure-triage-dashboard/web/src/components/ValidationPanel.tsx`

**What it is:** Summarizes the browser re-runs: how many were reproduced,
not reproduced, intermittent, inconclusive or not eligible — each a link to
its failure.

**Why it exists:** "It failed again in a clean browser" vs "passed on
re-run" is the strongest evidence in the assessment — this surfaces it.

**Known open defects link to Jira:** each test case ID in "Test case IDs of
known open defects" is shown with its Jira bug key (e.g. `SHOP-T402 ·
SHOP-1301`) and opens that bug in Jira in a new tab.

The panel has no footer note (the "not re-executed" count and the "a passing
re-run is never proof" remark were removed).
