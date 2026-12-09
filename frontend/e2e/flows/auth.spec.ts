import { expect, test } from '@playwright/test';
import { ownerWithSite, PASSWORD, uniqueEmail } from '../support/api';

/** F2.3.2 / F13.5.1: sign up into onboarding; log out and back in to the builder. */
test('signing up goes straight to onboarding', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Email').fill(uniqueEmail('signup'));
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/onboarding\/[^/]+\/business$/);
  await expect(page.getByLabel('Business name')).toBeVisible();
});

test('logging out and back in returns to the builder', async ({ page }) => {
  const { owner, project } = await ownerWithSite(page, 'relogin');
  await page.goto(`/projects/${project.id}`);
  await page.getByRole('button', { name: /^Your account/ }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Email').fill(owner.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${project.id}`));
});
