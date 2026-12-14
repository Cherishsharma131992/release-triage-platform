# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: catalog.spec.ts >> Product search is case-insensitive
- Location: automation-scripts\catalog.spec.ts:10:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('heading', { name: 'Desk Lamp' })
Expected: visible
Timeout: 3000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('heading', { name: 'Desk Lamp' }) with timeout 3000ms
  - waiting for getByRole('heading', { name: 'Desk Lamp' })

```

```yaml
- navigation:
  - link "Home":
    - /url: /
  - link "Products":
    - /url: /products
  - link "Cart":
    - /url: /cart
  - link "Sign in":
    - /url: /login
- main:
  - heading "Products" [level=1]
  - text: Search
  - textbox "Search": lamp
  - button "Search"
  - status
  - paragraph: No products found
  - paragraph: 0 result(s)
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | import { zephyr } from './support/tcmLink';
  3  | 
  4  | test('Product catalog lists all products', async ({ page }) => {
  5  |   await zephyr('DEMO-T3', 'automation-scripts/catalog.spec.ts');
  6  |   await page.goto('/products');
  7  |   await expect(page.getByText('4 result(s)')).toBeVisible();
  8  | });
  9  | 
  10 | test('Product search is case-insensitive', async ({ page }) => {
  11 |   await zephyr('DEMO-T4', 'automation-scripts/catalog.spec.ts');
  12 |   await page.goto('/products?q=lamp');
> 13 |   await expect(page.getByRole('heading', { name: 'Desk Lamp' })).toBeVisible({ timeout: 3_000 });
     |                                                                  ^ Error: expect(locator).toBeVisible() failed
  14 | });
  15 | 
  16 | test('Product cards show formatted prices', async ({ page }) => {
  17 |   await zephyr('DEMO-T10', 'automation-scripts/catalog.spec.ts');
  18 |   await page.goto('/products');
  19 |   // Script bug on purpose: the page uses `.price`, not `.price-tag`.
  20 |   const price = await (await page.$('.price-tag'))!.textContent();
  21 |   expect(price).toBe('€40.00');
  22 | });
  23 | 
```