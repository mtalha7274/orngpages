import { expect, test } from '@playwright/test';
import { finishSite, INTAKE, ownerWithSite } from '../support/api';

/** docs/archive/MULTI-PROJECT-PLAN.md M5.2: a second site from the switcher, switching between sites without state
 * bleeding over, then deleting the second site and restoring it. */
test('an owner creates, switches between, deletes and restores sites', async ({ page }) => {
  const { owner, project: first } = await ownerWithSite(page, 'multi');
  const { headers } = owner;

  // The switcher is there with one site, and starts a new one.
  await page.goto(`/projects/${first.id}`);
  await page.getByRole('button', { name: 'Switch site' }).click();
  await page.getByRole('menuitem', { name: 'New site' }).click();
  await expect(page).toHaveURL(/\/onboarding\/[^/]+\/business/);
  const secondId = /\/onboarding\/([^/]+)\//.exec(page.url())![1]!;
  await expect(page.getByText('Your new site.')).toBeVisible();
  await finishSite(page, headers, secondId, { ...INTAKE, businessName: 'Coral Reef Pools' });

  // Switching back and forth shows each site's own name and builder.
  await page.goto(`/projects/${secondId}`);
  const switcher = page.getByRole('button', { name: 'Switch site' });
  await expect(switcher).toContainText('Coral Reef Pools');
  await switcher.click();
  await page.getByRole('menuitem', { name: /Blue Lagoon Pools/ }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${first.id}$`));
  await expect(switcher).toContainText('Blue Lagoon Pools');

  // "Your sites" lists both; delete the second one.
  await switcher.click();
  await page.getByRole('menuitem', { name: 'All sites' }).click();
  await expect(page.getByRole('heading', { name: 'Your sites' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Coral Reef Pools' })).toBeVisible();
  await page.getByRole('button', { name: 'More for Coral Reef Pools' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('button', { name: 'Delete site' }).click();
  const deleted = page.getByRole('region', { name: 'Recently deleted' });
  await expect(deleted.getByText('Coral Reef Pools')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Coral Reef Pools' })).toHaveCount(0);

  // It's gone from the API (and so from the sites host), but restorable.
  expect((await page.request.get(`/api/v1/projects/${secondId}`, { headers })).status()).toBe(404);
  await deleted.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('link', { name: 'Open Coral Reef Pools' })).toBeVisible();
  expect((await page.request.get(`/api/v1/projects/${secondId}`, { headers })).status()).toBe(200);
});
