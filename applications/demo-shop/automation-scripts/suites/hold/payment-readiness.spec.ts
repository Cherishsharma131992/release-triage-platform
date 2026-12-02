// HOLD suite: payment readiness run against a build with slow payment confirmation (BUGS=payment-delay).
// One business-critical test fails its 1-second confirmation SLA. The Playwright MCP re-run follows the test
// case steps, which only wait for "Order confirmed", so it passes: a probable defect that cannot be reproduced.
// The platform treats that as INCONCLUSIVE -> HOLD (REL-007 validation incomplete, REL-009 low confidence).
// Pass rate stays at 90% (9/10), so no NO-GO rule fires.
import { expect, test } from '@playwright/test';
import { zephyr } from '../../support/tcmLink';
import { addToCart, checkout, signIn } from '../../support/shop';

const script = 'automation-scripts/suites/hold/payment-readiness.spec.ts';

test('Payment readiness: sign in with valid credentials', async ({ page }) => {
  await zephyr('DEMO-T35', script);
  await signIn(page, 'qa@shop.test', 'Passw0rd!');
  await expect(page.getByRole('heading')).toHaveText('Welcome back, QA');
});

test('Payment readiness: wrong password is rejected', async ({ page }) => {
  await zephyr('DEMO-T36', script);
  await signIn(page, 'qa@shop.test', 'not-the-password');
  await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
});

test('Payment readiness: catalog lists all four products', async ({ page }) => {
  await zephyr('DEMO-T37', script);
  await page.goto('/products');
  await expect(page.getByText('4 result(s)')).toBeVisible();
});

test('Payment readiness: Desk Lamp price is formatted', async ({ page }) => {
  await zephyr('DEMO-T38', script);
  await page.goto('/products');
  await expect(page.getByTestId('product-p1').locator('.price')).toHaveText('€40.00');
});

test('Payment readiness: add Monitor Arm to the cart', async ({ page }) => {
  await zephyr('DEMO-T39', script);
  await addToCart(page, 'Monitor Arm');
  await expect(page.getByRole('status')).toHaveText('Added to cart');
});

test('Payment readiness: cart lists the added product', async ({ page }) => {
  await zephyr('DEMO-T40', script);
  await checkout(page, 'France', 'Standing Desk');
  await expect(page.locator('#items')).toHaveText('Standing Desk €400.00');
});

test('Payment readiness: French VAT on Standing Desk', async ({ page }) => {
  await zephyr('DEMO-T41', script);
  await checkout(page, 'France', 'Standing Desk');
  await expect(page.locator('#vat')).toHaveText('€80.00');
  await expect(page.locator('#total')).toHaveText('€480.00');
});

test('Payment readiness: Standing Desk ships to United States without VAT', async ({ page }) => {
  await zephyr('DEMO-T42', script);
  await checkout(page, 'United States', 'Standing Desk');
  await expect(page.locator('#vat')).toHaveText('€0.00');
  await expect(page.locator('#total')).toHaveText('€400.00');
});

test('Payment readiness: order is confirmed within the 1-second SLA', async ({ page }) => {
  await zephyr('DEMO-T43', script);
  await checkout(page, 'France', 'Desk Lamp');
  await page.getByRole('button', { name: 'Place order' }).click();
  // Payment SLA: the confirmation must be shown within 1 second.
  await expect(page.locator('#result')).toHaveText('Order confirmed', { timeout: 1_000 });
});

test('Payment readiness: empty cart shows the empty state', async ({ page }) => {
  await zephyr('DEMO-T44', script);
  await page.goto('/cart');
  await expect(page.locator('#items')).toHaveText('Your cart is empty');
});
