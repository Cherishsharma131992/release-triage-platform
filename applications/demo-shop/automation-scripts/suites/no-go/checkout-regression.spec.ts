// NO-GO suite: checkout regression run against a build with the German VAT bug (BUGS=vat).
// Two business-critical German VAT tests fail with a wrong amount; Playwright MCP reproduces them -> NO-GO
// (REL-001 pass rate 80%, REL-003 validated new defect, REL-004 business-critical failure, REL-005 risk).
import { expect, test } from '@playwright/test';
import { zephyr } from '../../support/tcmLink';
import { addToCart, checkout, signIn } from '../../support/shop';

const script = 'automation-scripts/suites/no-go/checkout-regression.spec.ts';

test('Checkout regression: customer signs in before checkout', async ({ page }) => {
  await zephyr('DEMO-T25', script);
  await signIn(page, 'qa@shop.test', 'Passw0rd!');
  await expect(page.getByRole('heading')).toHaveText('Welcome back, QA');
});

test('Checkout regression: Standing Desk price is listed', async ({ page }) => {
  await zephyr('DEMO-T26', script);
  await page.goto('/products');
  await expect(page.getByTestId('product-p3').locator('.price')).toHaveText('€400.00');
});

test('Checkout regression: add Standing Desk to the cart', async ({ page }) => {
  await zephyr('DEMO-T27', script);
  await addToCart(page, 'Standing Desk');
  await expect(page.getByRole('status')).toHaveText('Added to cart');
});

test('Checkout regression: cart subtotal for two products', async ({ page }) => {
  await zephyr('DEMO-T28', script);
  await checkout(page, 'France', 'Desk Lamp', 'Monitor Arm');
  await expect(page.locator('#subtotal')).toHaveText('€100.00');
});

test('Checkout regression: French VAT on Office Chair', async ({ page }) => {
  await zephyr('DEMO-T29', script);
  await checkout(page, 'France', 'Office Chair');
  await expect(page.locator('#vat')).toHaveText('€30.00');
  await expect(page.locator('#total')).toHaveText('€180.00');
});

test('Checkout regression: no VAT for United States orders', async ({ page }) => {
  await zephyr('DEMO-T30', script);
  await checkout(page, 'United States', 'Desk Lamp');
  await expect(page.locator('#vat')).toHaveText('€0.00');
  await expect(page.locator('#total')).toHaveText('€40.00');
});

test('Checkout regression: German VAT on Office Chair', async ({ page }) => {
  await zephyr('DEMO-T31', script);
  await checkout(page, 'Germany', 'Office Chair');
  await expect(page.locator('#vat')).toHaveText('€28.50', { timeout: 3_000 });
  await expect(page.locator('#total')).toHaveText('€178.50');
});

test('Checkout regression: German VAT on a multi-item cart', async ({ page }) => {
  await zephyr('DEMO-T32', script);
  await checkout(page, 'Germany', 'Desk Lamp', 'Monitor Arm');
  await expect(page.locator('#vat')).toHaveText('€19.00', { timeout: 3_000 });
  await expect(page.locator('#total')).toHaveText('€119.00');
});

test('Checkout regression: order confirmation after payment', async ({ page }) => {
  await zephyr('DEMO-T33', script);
  await checkout(page, 'France', 'Office Chair');
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.locator('#result')).toHaveText('Order confirmed', { timeout: 10_000 });
});

test('Checkout regression: empty cart cannot be ordered', async ({ page }) => {
  await zephyr('DEMO-T34', script);
  await page.goto('/cart');
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.locator('#result')).toHaveText('Your cart is empty');
});
