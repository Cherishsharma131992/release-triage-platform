# File: `failure-triage-dashboard/server/src/pipeline/jiraCorrelation.ts`

**What it is:** The matchmaker between failures and Jira issues. It scores
candidates by several methods: a direct test-case link (strongest), matching
error text/keywords, shared components, and test-key mentions. It returns
the best match plus how it matched and its score — or nothing if no issue is
close enough.

**Same error:** if the issue's summary or description contains the
failure's exact error (normalised, up to Playwright's call log) and that
error names a specific quoted value, such as `'Desk Lamp'`, the score gets a
+0.2 bonus ("Issue describes the same error"). This finds a bug that was
reported for another test case failing the same way. For example, SCRUM-19
was reported for C49 and matches C90. Generic errors without a quoted value,
such as a plain timeout, get no bonus. The text-similarity floor still
applies.

**When it runs:** twice for a new failure. First with the error of the
automation run (before Playwright MCP). If no open defect matches and the
Playwright MCP re-run fails, again with each distinct error message of the
failed re-run attempts, against a fresh list of open defects. A match from
the second search starts its reasons with "Found by a second Jira search
with the error from Playwright MCP re-run attempt N".

**Why it exists:** Correctly saying "this failure is already tracked as
SCRUM-5" is worth a lot; wrongly saying it is worse than saying nothing, so
matches need evidence.
