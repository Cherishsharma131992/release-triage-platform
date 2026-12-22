# File: `failure-triage-dashboard/server/src/pipeline/revalidation.ts`

**What it is:** Decides what the browser re-runs *mean*. After the configured
attempts it labels the result:

- **REPRODUCED** — failed again → strong evidence it's a real problem
- **NOT_REPRODUCED** — passed cleanly → flaky/timing leaning
- **INTERMITTENT** — mixed results → flaky
- **DIFFERENT_FAILURE** — failed, but a *different* error
- **INCONCLUSIVE** — couldn't run (browser error, unparseable steps)

`sameUnmetExpectation` spots that two differently-worded errors are really
the same failed assertion. `sameInfrastructureFailure` does the same for outages:
the script's `ECONNREFUSED 127.0.0.1:4199` and the browser's
`net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/health` are the same kind of
failure on the same host and port, so the re-run counts as REPRODUCED. It also marks tests as NOT_ELIGIBLE (no re-run
approval) or NOT_REQUIRED.

**Why it exists:** A re-run is evidence, not a verdict — this file translates
it into a careful verdict category.
