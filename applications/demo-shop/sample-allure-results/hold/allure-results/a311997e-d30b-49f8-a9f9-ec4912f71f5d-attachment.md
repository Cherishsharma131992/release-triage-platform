# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: payment-readiness.spec.ts >> Payment readiness: product search ignores letter case
- Location: automation-scripts\suites\hold\payment-readiness.spec.ts:62:1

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
  1  | // HOLD suite: payment readiness run against a build with the case-sensitive search bug (BUGS=search).
  2  | // One non-business-critical test (DEMO-T45) fails on that bug, which is tracked by an open, non-blocking Jira
  3  | // defect (priority Medium -> severity Major) without a business waiver -> REL-006 -> HOLD.
  4  | // Pass rate stays at 90% (9/10) and no business-critical test fails, so no NO-GO rule fires.
  5  | // The Jira issue must link the test case: label it with the test case key (TestRail C-key when TCM_ADAPTER=testrail).
  6  | import { expect, test } from '@playwright/test';
  7  | import { zephyr } from '../../support/tcmLink';
  8  | import { addToCart, checkout, signIn } from '../../support/shop';
  9  | 
  10 | const script = 'automation-scripts/suites/hold/payment-readiness.spec.ts';
  11 | 
  12 | test('Payment readiness: sign in with valid credentials', async ({ page }) => {
  13 |   await zephyr('DEMO-T35', script);
  14 |   await signIn(page, 'qa@shop.test', 'Passw0rd!');
  15 |   await expect(page.getByRole('heading')).toHaveText('Welcome back, QA');
  16 | });
  17 | 
  18 | test('Payment readiness: wrong password is rejected', async ({ page }) => {
  19 |   await zephyr('DEMO-T36', script);
  20 |   await signIn(page, 'qa@shop.test', 'not-the-password');
  21 |   await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
  22 | });
  23 | 
  24 | test('Payment readiness: catalog lists all four products', async ({ page }) => {
  25 |   await zephyr('DEMO-T37', script);
  26 |   await page.goto('/products');
  27 |   await expect(page.getByText('4 result(s)')).toBeVisible();
  28 | });
  29 | 
  30 | test('Payment readiness: Desk Lamp price is formatted', async ({ page }) => {
  31 |   await zephyr('DEMO-T38', script);
  32 |   await page.goto('/products');
  33 |   await expect(page.getByTestId('product-p1').locator('.price')).toHaveText('€40.00');
  34 | });
  35 | 
  36 | test('Payment readiness: add Monitor Arm to the cart', async ({ page }) => {
  37 |   await zephyr('DEMO-T39', script);
  38 |   await addToCart(page, 'Monitor Arm');
  39 |   await expect(page.getByRole('status')).toHaveText('Added to cart');
  40 | });
  41 | 
  42 | test('Payment readiness: cart lists the added product', async ({ page }) => {
  43 |   await zephyr('DEMO-T40', script);
  44 |   await checkout(page, 'France', 'Standing Desk');
  45 |   await expect(page.locator('#items')).toHaveText('Standing Desk €400.00');
  46 | });
  47 | 
  48 | test('Payment readiness: French VAT on Standing Desk', async ({ page }) => {
  49 |   await zephyr('DEMO-T41', script);
  50 |   await checkout(page, 'France', 'Standing Desk');
  51 |   await expect(page.locator('#vat')).toHaveText('€80.00');
  52 |   await expect(page.locator('#total')).toHaveText('€480.00');
  53 | });
  54 | 
  55 | test('Payment readiness: Standing Desk ships to United States without VAT', async ({ page }) => {
  56 |   await zephyr('DEMO-T42', script);
  57 |   await checkout(page, 'United States', 'Standing Desk');
  58 |   await expect(page.locator('#vat')).toHaveText('€0.00');
  59 |   await expect(page.locator('#total')).toHaveText('€400.00');
  60 | });
  61 | 
  62 | test('Payment readiness: product search ignores letter case', async ({ page }) => {
  63 |   await zephyr('DEMO-T45', script);
  64 |   await page.goto('/products?q=lamp');
> 65 |   await expect(page.getByRole('heading', { name: 'Desk Lamp' })).toBeVisible({ timeout: 3_000 });
     |                                                                  ^ Error: expect(locator).toBeVisible() failed
  66 | });
  67 | 
  68 | test('Payment readiness: empty cart shows the empty state', async ({ page }) => {
  69 |   await zephyr('DEMO-T44', script);
  70 |   await page.goto('/cart');
  71 |   await expect(page.locator('#items')).toHaveText('Your cart is empty');
  72 | });
  73 | 
```