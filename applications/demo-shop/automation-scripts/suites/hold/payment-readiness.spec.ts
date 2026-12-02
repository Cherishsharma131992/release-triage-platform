// HOLD suite: payment readiness run against a build with the case-sensitive search bug (BUGS=search).
// One non-business-critical test (DEMO-T45) fails on that bug, which is tracked by an open, non-blocking Jira
// defect (priority Medium -> severity Major) without a business waiver -> REL-006 -> HOLD.
// Pass rate stays at 90% (9/10) and no business-critical test fails, so no NO-GO rule fires.
// The Jira issue must link the test case: label it with the test case key (TestRail C-key when TCM_ADAPTER=testrail).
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

test('Payment readiness: product search ignores letter case', async ({ page }) => {
  await zephyr('DEMO-T45', script);
  await page.goto('/products?q=lamp');
  await expect(page.getByRole('heading', { name: 'Desk Lamp' })).toBeVisible({ timeout: 3_000 });
});

test('Payment readiness: empty cart shows the empty state', async ({ page }) => {
  await zephyr('DEMO-T44', script);
  await page.goto('/cart');
  await expect(page.locator('#items')).toHaveText('Your cart is empty');
});
