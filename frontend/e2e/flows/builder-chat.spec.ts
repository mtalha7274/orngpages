import { expect, test } from '@playwright/test';
import { E2E_SITES_PORT } from '../../playwright.config';
import { ownerWithSite } from '../support/api';

/** F7.9.3 / F8.8.2 / F9.5.2 / F13.5.7: chat → edit → preview → undo, then publish from the chat. Runs against the
 * real API with the scripted model (`AI_FAKE_MODEL`). */
test.describe('builder chat', () => {
  test('a change request edits the site, and Undo puts it back', async ({ page }) => {
    const { project } = await ownerWithSite(page, 'chat');
    await page.goto(`/projects/${project.id}`);

    const composer = page.getByPlaceholder('Describe a change…');
    await composer.fill('Make the colours green');
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    await expect(page.getByText('Updating the colours…').first()).toBeVisible();
    await expect(page.getByText('Done!').first()).toBeVisible();
    const preview = page.frameLocator('iframe[title]').first();
    await expect(preview.locator('body')).toBeVisible();

    const chat = page.getByRole('log', { name: 'Conversation with the AI' });
    await chat.getByRole('button', { name: 'Undo' }).click();
    await expect(chat.getByRole('button', { name: 'Redo' })).toBeVisible();
  });

  test('"publish my site" puts it live on its own address', async ({ page }) => {
    const { project } = await ownerWithSite(page, 'publish');
    await page.goto(`/projects/${project.id}`);

    await page.getByPlaceholder('Describe a change…').fill('Publish my site');
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    // An explicit request is the owner's go-ahead, so there's no confirmation card (B10.6.2).
    await expect(page.getByText('Your site is live')).toBeVisible({ timeout: 30_000 });

    const siteUrl = `http://${project.slug}.lvh.me:${E2E_SITES_PORT}/`;
    await expect
      .poll(async () => (await page.request.get(siteUrl)).status(), { timeout: 30_000 })
      .toBe(200);
    const site = await page.request.get(siteUrl);
    expect(await site.text()).toContain('Blue Lagoon Pools');
  });
});
