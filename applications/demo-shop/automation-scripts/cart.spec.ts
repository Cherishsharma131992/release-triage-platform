import { expect, test } from '@playwright/test';
import { zephyr } from './support/tcmLink';

test('Add a product to the cart', async ({ page }) => {
  await zephyr('DEMO-T5', 'automation-scripts/cart.spec.ts');
  await page.goto('/products');
  await page.getByRole('button', { name: 'Add Desk Lamp to cart' }).click();
  await expect(page.getByRole('status')).toHaveText('Added to cart');
});

test('Empty cart shows empty state', async ({ page }) => {
  await zephyr('DEMO-T14', 'automation-scripts/cart.spec.ts');
  await page.goto('/cart');
  await expect(page.getByText('Your cart is empty')).toBeVisible();
});

// Deliberately broken locator (demo of a script fix for the triage dashboard): /to cart/ matches all four
// "Add … to cart" buttons, so Playwright fails with a strict mode violation. The fix:
// page.getByRole('button', { name: 'Add Office Chair to cart' }).
test('Add Office Chair to the cart', async ({ page }) => {
  await zephyr('DEMO-T46', 'automation-scripts/cart.spec.ts');
  await page.goto('/products');
  await page.getByRole('button', { name: /to cart/ }).click();
  await expect(page.getByRole('status')).toHaveText('Added to cart');
});
