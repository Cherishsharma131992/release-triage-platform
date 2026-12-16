# File: `failure-triage-dashboard/web/src/components/FailuresTable.tsx`

**What it is:** The full table of failed tests: key, name, classification,
re-run verdict, Jira match, release impact. Filterable by category; clicking
a row opens the detail drawer.

**Why it exists:** The working list behind the summary panels.

**Jira column:** the matched Jira defect key (e.g. `SHOP-1301`) is a link
that opens the issue in Jira in a new tab, without opening the failure
drawer. Bugs reported from the dashboard were already links.
