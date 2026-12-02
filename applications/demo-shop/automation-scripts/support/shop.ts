import type { Page } from '@playwright/test';

/** Shared flows for the release-decision suites (automation-scripts/suites). */
export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await Promise.all([page.waitForResponse('**/login'), page.getByRole('button', { name: 'Sign in' }).click()]);
}

/** Adds the products (by name) to the cart from the catalog page. */
export async function addToCart(page: Page, ...products: string[]): Promise<void> {
  await page.goto('/products');
  for (const product of products) await page.getByRole('button', { name: `Add ${product} to cart` }).click();
}

/** Adds the products, opens the cart and selects the shipping country. */
export async function checkout(page: Page, country: string, ...products: string[]): Promise<void> {
  await addToCart(page, ...products);
  await page.goto('/cart');
  await page.getByLabel('Country').selectOption(country);
}
