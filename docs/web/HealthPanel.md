# File: `failure-triage-dashboard/web/src/components/HealthPanel.tsx`

**What it is:** Shows each integration's status (Allure, Zephyr, Jira,
Playwright) as OK or UNAVAILABLE, with its message. Also shows release
health stats.

**Why it exists:** A decision made with a dead integration is suspect — this
makes the plumbing visible at a glance.

The note under the health blocks (how many failures were re-run and which
pass rate the release criteria use) is no longer shown on the dashboard; the
PDF report still has it.
