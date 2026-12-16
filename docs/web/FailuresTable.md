# File: `failure-triage-dashboard/web/src/components/FailuresTable.tsx`

**What it is:** The full table of failed tests: key, name, classification,
re-run verdict, Jira match, release impact. Filterable by category; clicking
a row opens the detail drawer.

**Why it exists:** The working list behind the summary panels.

**Jira column:** the matched Jira defect key (e.g. `SHOP-1301`) is a link
that opens the issue in Jira in a new tab, without opening the failure
drawer. Bugs reported from the dashboard were already links.

**Closed bug is back:** when a failure would show "Report bug in Jira" but a
closed (Done) Jira bug matches it, the Jira column shows two buttons
instead: **Reopen existing bug <KEY>** (opens a dialog with the bug, why it
matches and an editable comment, then reopens it in Jira) and **Report new
bug in Jira** (the usual bug report). After reopening, the row shows the
bug as "Reopened from dashboard".
