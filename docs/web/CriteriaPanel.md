# File: `failure-triage-dashboard/web/src/components/CriteriaPanel.tsx`

**What it is:** Lists every release-policy check that ran — its name, PASS or
FAIL, and the evidence behind it (e.g. "pass rate 57% < 80%").

**Why it exists:** The decision is only trustworthy if each rule that fired
is visible — this is the audit view of the rulebook.

**Not shown on the dashboard:** the panel is no longer rendered in
`App.tsx`. The release policy still evaluates every criterion on the server
and the decision (GO / NO-GO / HOLD, blockers, outstanding validations) still
comes from it; the criteria remain in the PDF report and the API. Render
`<CriteriaPanel a={assessment} />` in `App.tsx` again to show it.
