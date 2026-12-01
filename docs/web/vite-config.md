# File: `failure-triage-dashboard/web/vite.config.ts`

**What it is:** Vite's config — enables React and proxies `/api/*` requests
to the server on port 4000 during development.

**Why it exists:** So `npm run dev` in `failure-triage-dashboard/web/` "just works" against the API.
