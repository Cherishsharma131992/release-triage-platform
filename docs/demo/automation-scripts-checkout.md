# File: `applications/demo-shop/automation-scripts/checkout.spec.ts`

**What it is:** Checkout tests, including the German-VAT assertion that hits
the injected VAT bug (DEMO-T6 → reproduced on every re-run → the
release-blocking defect) and other passing checkout flows.

**Why it exists:** Produces the headline real bug of the demo.
