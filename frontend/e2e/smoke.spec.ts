import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './support/a11y';

test('signed-out visitors see the landing page', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Tell us about your business' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Your website, built by chatting · OrngPages');
  await expectNoA11yViolations(page);
});

test('login still works as a direct link', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page).toHaveTitle('Log in · OrngPages');
});

test('protected pages remember where to return after login', async ({ page }) => {
  await page.goto('/billing');
  await expect(page).toHaveURL(/\/login\?next=%2Fbilling$/);
});

test('unknown pages show the 404 screen', async ({ page }) => {
  await page.goto('/this-page-does-not-exist');
  await expect(page.getByRole('heading', { name: "We couldn't find that page" })).toBeVisible();
  await expectNoA11yViolations(page);
});
