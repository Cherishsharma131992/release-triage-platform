# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: home.spec.ts >> Home page shows recommendations
- Location: automation-scripts\home.spec.ts:10:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator:  locator('#recs')
Expected: "Desk Lamp, Monitor Arm"
Received: "Loading recommendations…"
Timeout:  800ms

Call log:
  - Expect "toHaveText" locator('#recs') with timeout 800ms
  - waiting for locator('#recs')
    8 × locator resolved to <div id="recs">Loading recommendations…</div>
      - unexpected value "Loading recommendations…"

```

```yaml
- text: Loading recommendations…
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | import { zephyr } from './support/tcmLink';
  3  | 
  4  | test('Home page loads', async ({ page }) => {
  5  |   await zephyr('DEMO-T13', 'automation-scripts/home.spec.ts');
  6  |   await page.goto('/');
  7  |   await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demo Shop');
  8  | });
  9  | 
  10 | test('Home page shows recommendations', async ({ page }) => {
  11 |   await zephyr('DEMO-T9', 'automation-scripts/home.spec.ts');
  12 |   await page.goto('/');
  13 |   // Too-short wait on purpose: recommendations load after 2-4s, so this fails on timing, not on a product bug.
> 14 |   await expect(page.locator('#recs')).toHaveText('Desk Lamp, Monitor Arm', { timeout: 800 });
     |                                       ^ Error: expect(locator).toHaveText(expected) failed
  15 | });
  16 | 
```