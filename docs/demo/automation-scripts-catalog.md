# File: `applications/demo-shop/automation-scripts/catalog.spec.ts`

**What it is:** Catalog tests including the search test that hits the
injected case-sensitivity bug (DEMO-T4 → APPLICATION_DEFECT, matched to
Jira) and a price-label test whose error looks like a script bug (DEMO-T10
→ passes on re-run → AUTOMATION_SCRIPT).

**Why it exists:** Produces the "known Jira defect" and "bad test script"
categories.
