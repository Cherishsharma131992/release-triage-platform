# File: `failure-triage-dashboard/web/src/components/AuditFooter.tsx`

**What it is:** The audit strip at the bottom: which policy version+hash
decided this, which AI provider/model, platform version, and timestamps.

**Why it exists:** Regulatory-style traceability — you can always answer
"exactly which rules and which model produced this decision?"

**Not shown on the dashboard:** the footer is no longer rendered in
`App.tsx`. The same audit details (assessment id, triage engine, policy and
hash, analysis time, platform version) stay in the PDF report and the API.
