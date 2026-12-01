# File: `failure-triage-dashboard/web/src/components/ValidationPanel.tsx`

**What it is:** Summarizes the browser re-runs: how many were reproduced,
not reproduced, intermittent, inconclusive or not eligible — each a link to
its failure.

**Why it exists:** "It failed again in a clean browser" vs "passed on
re-run" is the strongest evidence in the assessment — this surfaces it.
