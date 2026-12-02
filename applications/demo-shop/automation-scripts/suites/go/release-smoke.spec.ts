// GO suite: release smoke checks that stay clear of every injectable bug (vat, search, payment-delay),
// so all 10 tests pass and every release-policy rule is met -> GO.
import { expect, test } from '@playwright/test';
import { zephyr } from '../../support/tcmLink';
import { addToCart, checkout, signIn } from '../../support/shop';

const script = 'automation-scripts/suites/go/release-smoke.spec.ts';

test('Smoke: home page shows the shop tagline', async ({ page }) => {
  await zephyr('DEMO-T15', script);
  await page.goto('/');
  await expect(page.getByText('Office furniture for focused work.')).toBeVisible();
});

test('Smoke: navigation opens the product catalog', async ({ page }) => {
  await zephyr('DEMO-T16', script);
  await page.goto('/');
  await page.getByRole('link', { name: 'Products' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Products');
});

test('Smoke: registered customer reaches the account page', async ({ page }) => {
  await zephyr('DEMO-T17', script);
  await signIn(page, 'qa@shop.test', 'Passw0rd!');
  await expect(page.getByText('Your orders will appear here.')).toBeVisible();
});

test('Smoke: sign in rejects an unknown account', async ({ page }) => {
  await zephyr('DEMO-T18', script);
  await signIn(page, 'nobody@shop.test', 'Whatever1!');
  await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
});

test('Smoke: search with matching case finds both desks', async ({ page }) => {
  await zephyr('DEMO-T19', script);
  await page.goto('/products?q=Desk');
  await expect(page.getByText('2 result(s)')).toBeVisible();
});

test('Smoke: search without matches shows the empty state', async ({ page }) => {
  await zephyr('DEMO-T20', script);
  await page.goto('/products?q=Sofa');
  await expect(page.getByText('No products found')).toBeVisible();
});

test('Smoke: add Office Chair to the cart', async ({ page }) => {
  await zephyr('DEMO-T21', script);
  await addToCart(page, 'Office Chair');
  await expect(page.getByRole('status')).toHaveText('Added to cart');
});

test('Smoke: cart subtotal for Monitor Arm', async ({ page }) => {
  await zephyr('DEMO-T22', script);
  await checkout(page, 'France', 'Monitor Arm');
  await expect(page.locator('#subtotal')).toHaveText('€60.00');
});

test('Smoke: checkout applies no VAT for United States', async ({ page }) => {
  await zephyr('DEMO-T23', script);
  await checkout(page, 'United States', 'Office Chair');
  await expect(page.locator('#vat')).toHaveText('€0.00');
  await expect(page.locator('#total')).toHaveText('€150.00');
});

test('Smoke: placing an order is confirmed', async ({ page }) => {
  await zephyr('DEMO-T24', script);
  await checkout(page, 'France', 'Monitor Arm');
  await page.getByRole('button', { name: 'Place order' }).click();
  // Generous wait: this smoke check verifies the order completes, not how fast.
  await expect(page.locator('#result')).toHaveText('Order confirmed', { timeout: 10_000 });
});
