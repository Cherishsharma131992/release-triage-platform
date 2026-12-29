# Files: `integrations/test-management/zephyr/fileZephyr.ts`, `integrations/project-management/jira/fileJira.ts`, `platform/contracts/jsonFile.ts`

**What it is:** Two simple adapters that read **JSON export files** instead
of real systems:

- `FileTestCaseAdapter` (`zephyr/fileZephyr.ts`) — test cases from `applications/demo-shop/test-cases/test-cases.json`
- `FileDefectAdapter` (`jira/fileJira.ts`) — Jira-style issues from `applications/demo-shop/jira/jira-issues.json`

Both share the JSON helpers in `shared/jsonFile.ts` and re-read the file on every call, so editing the JSON is instantly
reflected.

**Why it exists:** Lets the whole real pipeline run end-to-end with zero
accounts — which is how the demo works on machines with no Zephyr/Jira.
