# File: `failure-triage-dashboard/server/config/release-policy.yaml`

**What it is:** The **release rulebook**, in a readable YAML file. It
declares the thresholds and hard rules, e.g. minimum pass rate, whether
business-critical failures block, whether open critical defects block,
whether a valid waiver can lift a defect, confidence floors, and how many
re-run attempts to make.

`thresholds.passRateBasis` chooses which pass rate the pass-rate rule
(REL-001) and the risk penalty use: `after-revalidation` (default; failures
that passed on their Playwright MCP re-run count as passed) or
`automation-run` (the raw automation result).

`thresholds.waivedFailuresCountAsPassed` (default `true`): failures whose
Jira defect has an approved business waiver count as passed in that pass
rate, because the business has accepted the risk.

REL-010 (`new-application-defects-reported`, NO_GO): every new application
defect reproduced by Playwright MCP must be reported in Jira, whatever the
test priority.

REL-011 (`different-failures-verified`, NO_GO): every new failure whose
Playwright MCP re-run failed differently must be manually verified.

REL-002 (`no-unwaived-blocking-defects`) is HOLD: an open blocking defect
without a business waiver holds the release, like a non-blocking one
(REL-006). Set its `onFail` to `NO_GO` to block the release instead.

**Why it exists:** The go/no-go logic lives here as data, not buried in code
— release managers can read and change the rules without touching the
engine. Its version and hash are stored with every decision.
