# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: checkout-regression.spec.ts >> Checkout regression: German VAT on Office Chair
- Location: automation-scripts\suites\no-go\checkout-regression.spec.ts:48:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator:  locator('#vat')
Expected: "€28.50"
Received: "€15.00"
Timeout:  3000ms

Call log:
  - Expect "toHaveText" locator('#vat') with timeout 3000ms
  - waiting for locator('#vat')
    10 × locator resolved to <span id="vat">€15.00</span>
       - unexpected value "€15.00"

```

```yaml
- text: €15.00
```

# Test source

```ts
  1  | // NO-GO suite: checkout regression run against a build with the German VAT bug (BUGS=vat).
  2  | // Two business-critical German VAT tests fail with a wrong amount; Playwright MCP reproduces them -> NO-GO
  3  | // (REL-001 pass rate 80%, REL-003 validated new defect, REL-004 business-critical failure, REL-005 risk).
  4  | import { expect, test } from '@playwright/test';
  5  | import { zephyr } from '../../support/tcmLink';
  6  | import { addToCart, checkout, signIn } from '../../support/shop';
  7  | 
  8  | const script = 'automation-scripts/suites/no-go/checkout-regression.spec.ts';
  9  | 
  10 | test('Checkout regression: customer signs in before checkout', async ({ page }) => {
  11 |   await zephyr('DEMO-T25', script);
  12 |   await signIn(page, 'qa@shop.test', 'Passw0rd!');
  13 |   await expect(page.getByRole('heading')).toHaveText('Welcome back, QA');
  14 | });
  15 | 
  16 | test('Checkout regression: Standing Desk price is listed', async ({ page }) => {
  17 |   await zephyr('DEMO-T26', script);
  18 |   await page.goto('/products');
  19 |   await expect(page.getByTestId('product-p3').locator('.price')).toHaveText('€400.00');
  20 | });
  21 | 
  22 | test('Checkout regression: add Standing Desk to the cart', async ({ page }) => {
  23 |   await zephyr('DEMO-T27', script);
  24 |   await addToCart(page, 'Standing Desk');
  25 |   await expect(page.getByRole('status')).toHaveText('Added to cart');
  26 | });
  27 | 
  28 | test('Checkout regression: cart subtotal for two products', async ({ page }) => {
  29 |   await zephyr('DEMO-T28', script);
  30 |   await checkout(page, 'France', 'Desk Lamp', 'Monitor Arm');
  31 |   await expect(page.locator('#subtotal')).toHaveText('€100.00');
  32 | });
  33 | 
  34 | test('Checkout regression: French VAT on Office Chair', async ({ page }) => {
  35 |   await zephyr('DEMO-T29', script);
  36 |   await checkout(page, 'France', 'Office Chair');
  37 |   await expect(page.locator('#vat')).toHaveText('€30.00');
  38 |   await expect(page.locator('#total')).toHaveText('€180.00');
  39 | });
  40 | 
  41 | test('Checkout regression: no VAT for United States orders', async ({ page }) => {
  42 |   await zephyr('DEMO-T30', script);
  43 |   await checkout(page, 'United States', 'Desk Lamp');
  44 |   await expect(page.locator('#vat')).toHaveText('€0.00');
  45 |   await expect(page.locator('#total')).toHaveText('€40.00');
  46 | });
  47 | 
  48 | test('Checkout regression: German VAT on Office Chair', async ({ page }) => {
  49 |   await zephyr('DEMO-T31', script);
  50 |   await checkout(page, 'Germany', 'Office Chair');
> 51 |   await expect(page.locator('#vat')).toHaveText('€28.50', { timeout: 3_000 });
     |                                      ^ Error: expect(locator).toHaveText(expected) failed
  52 |   await expect(page.locator('#total')).toHaveText('€178.50');
  53 | });
  54 | 
  55 | test('Checkout regression: German VAT on a multi-item cart', async ({ page }) => {
  56 |   await zephyr('DEMO-T32', script);
  57 |   await checkout(page, 'Germany', 'Desk Lamp', 'Monitor Arm');
  58 |   await expect(page.locator('#vat')).toHaveText('€19.00', { timeout: 3_000 });
  59 |   await expect(page.locator('#total')).toHaveText('€119.00');
  60 | });
  61 | 
  62 | test('Checkout regression: order confirmation after payment', async ({ page }) => {
  63 |   await zephyr('DEMO-T33', script);
  64 |   await checkout(page, 'France', 'Office Chair');
  65 |   await page.getByRole('button', { name: 'Place order' }).click();
  66 |   await expect(page.locator('#result')).toHaveText('Order confirmed', { timeout: 10_000 });
  67 | });
  68 | 
  69 | test('Checkout regression: empty cart cannot be ordered', async ({ page }) => {
  70 |   await zephyr('DEMO-T34', script);
  71 |   await page.goto('/cart');
  72 |   await page.getByRole('button', { name: 'Place order' }).click();
  73 |   await expect(page.locator('#result')).toHaveText('Your cart is empty');
  74 | });
  75 | 
```