# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: auth.spec.ts >> Loyalty customer can sign in
- Location: automation-scripts\auth.spec.ts:23:1

# Error details

```
Error: Test data missing: loyalty account loyal@shop.test not found in seed data for local-demo
```

# Page snapshot

```yaml
- generic [active] [ref=f1e1]:
  - navigation [ref=f1e2]:
    - link "Home" [ref=f1e3] [cursor=pointer]:
      - /url: /
    - link "Products" [ref=f1e4] [cursor=pointer]:
      - /url: /products
    - link "Cart" [ref=f1e5] [cursor=pointer]:
      - /url: /cart
    - link "Sign in" [ref=f1e6] [cursor=pointer]:
      - /url: /login
  - main [ref=f1e7]:
    - heading "Sign in" [level=1] [ref=f1e8]
    - generic [ref=f1e9]:
      - generic [ref=f1e10]:
        - text: Email
        - textbox "Email" [ref=f1e11]
      - generic [ref=f1e12]:
        - text: Password
        - textbox "Password" [ref=f1e13]
      - button "Sign in" [ref=f1e14]
    - alert [ref=f1e15]: Invalid email or password
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | import { zephyr } from './support/tcmLink';
  3  | 
  4  | async function signIn(page: import('@playwright/test').Page, email: string, password: string) {
  5  |   await page.goto('/login');
  6  |   await page.getByLabel('Email').fill(email);
  7  |   await page.getByLabel('Password').fill(password);
  8  |   await Promise.all([page.waitForResponse('**/login'), page.getByRole('button', { name: 'Sign in' }).click()]);
  9  | }
  10 | 
  11 | test('Sign in with valid credentials', async ({ page }) => {
  12 |   await zephyr('DEMO-T1', 'automation-scripts/auth.spec.ts');
  13 |   await signIn(page, 'qa@shop.test', 'Passw0rd!');
  14 |   await expect(page.getByRole('heading')).toHaveText('Welcome back, QA');
  15 | });
  16 | 
  17 | test('Sign in rejects a wrong password', async ({ page }) => {
  18 |   await zephyr('DEMO-T2', 'automation-scripts/auth.spec.ts');
  19 |   await signIn(page, 'qa@shop.test', 'wrong');
  20 |   await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
  21 | });
  22 | 
  23 | test('Loyalty customer can sign in', async ({ page }) => {
  24 |   await zephyr('DEMO-T12', 'automation-scripts/auth.spec.ts');
  25 |   await signIn(page, 'loyal@shop.test', 'Loyal123!');
  26 |   if (await page.getByRole('alert').count()) {
> 27 |     throw new Error('Test data missing: loyalty account loyal@shop.test not found in seed data for local-demo');
     |           ^ Error: Test data missing: loyalty account loyal@shop.test not found in seed data for local-demo
  28 |   }
  29 | });
  30 | 
```