# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: cart.spec.ts >> Add Office Chair to the cart
- Location: automation-scripts\cart.spec.ts:20:1

# Error details

```
Error: locator.click: Error: strict mode violation: getByRole('button', { name: /to cart/ }) resolved to 4 elements:
    1) <button onclick="add('p1')">Add Desk Lamp to cart</button> aka getByRole('button', { name: 'Add Desk Lamp to cart' })
    2) <button onclick="add('p2')">Add Office Chair to cart</button> aka getByRole('button', { name: 'Add Office Chair to cart' })
    3) <button onclick="add('p3')">Add Standing Desk to cart</button> aka getByRole('button', { name: 'Add Standing Desk to cart' })
    4) <button onclick="add('p4')">Add Monitor Arm to cart</button> aka getByRole('button', { name: 'Add Monitor Arm to cart' })

Call log:
  - waiting for getByRole('button', { name: /to cart/ })

```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - navigation [ref=e2]:
    - link "Home" [ref=e3] [cursor=pointer]:
      - /url: /
    - link "Products" [ref=e4] [cursor=pointer]:
      - /url: /products
    - link "Cart" [ref=e5] [cursor=pointer]:
      - /url: /cart
    - link "Sign in" [ref=e6] [cursor=pointer]:
      - /url: /login
  - main [ref=e7]:
    - heading "Products" [level=1] [ref=e8]
    - generic [ref=e9]:
      - generic [ref=e10]:
        - text: Search
        - textbox "Search" [ref=e11]
      - button "Search" [ref=e12]
    - status
    - generic [ref=e13]:
      - heading "Desk Lamp" [level=3] [ref=e14]
      - text: €40.00
      - button "Add Desk Lamp to cart" [ref=e15]
    - generic [ref=e16]:
      - heading "Office Chair" [level=3] [ref=e17]
      - text: €150.00
      - button "Add Office Chair to cart" [ref=e18]
    - generic [ref=e19]:
      - heading "Standing Desk" [level=3] [ref=e20]
      - text: €400.00
      - button "Add Standing Desk to cart" [ref=e21]
    - generic [ref=e22]:
      - heading "Monitor Arm" [level=3] [ref=e23]
      - text: €60.00
      - button "Add Monitor Arm to cart" [ref=e24]
    - paragraph [ref=e25]: 4 result(s)
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | import { zephyr } from './support/tcmLink';
  3  | 
  4  | test('Add a product to the cart', async ({ page }) => {
  5  |   await zephyr('DEMO-T5', 'automation-scripts/cart.spec.ts');
  6  |   await page.goto('/products');
  7  |   await page.getByRole('button', { name: 'Add Desk Lamp to cart' }).click();
  8  |   await expect(page.getByRole('status')).toHaveText('Added to cart');
  9  | });
  10 | 
  11 | test('Empty cart shows empty state', async ({ page }) => {
  12 |   await zephyr('DEMO-T14', 'automation-scripts/cart.spec.ts');
  13 |   await page.goto('/cart');
  14 |   await expect(page.getByText('Your cart is empty')).toBeVisible();
  15 | });
  16 | 
  17 | // Deliberately broken locator (demo of a script fix for the triage dashboard): /to cart/ matches all four
  18 | // "Add … to cart" buttons, so Playwright fails with a strict mode violation. The fix:
  19 | // page.getByRole('button', { name: 'Add Office Chair to cart' }).
  20 | test('Add Office Chair to the cart', async ({ page }) => {
  21 |   await zephyr('DEMO-T46', 'automation-scripts/cart.spec.ts');
  22 |   await page.goto('/products');
> 23 |   await page.getByRole('button', { name: /to cart/ }).click();
     |                                                       ^ Error: locator.click: Error: strict mode violation: getByRole('button', { name: /to cart/ }) resolved to 4 elements:
  24 |   await expect(page.getByRole('status')).toHaveText('Added to cart');
  25 | });
  26 | 
```