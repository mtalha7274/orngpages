import { expect, test } from '@playwright/test';
import { ownerWithSite } from '../support/api';

const SHOTS = process.env.E2E_SHOTS_DIR;

/** AI-KEYS-PLAN AK7: the AI tab against the real API (no model call): AI on, a key made and shown once, the Chatbot tab
 * still where it was. */
test('the AI tab makes a key, shows it once and keeps Chatbot apart', async ({ page }) => {
  test.setTimeout(120_000);
  const { owner, project } = await ownerWithSite(page, 'ai-keys');
  const turnedOn = await page.request.post(`/api/v1/projects/${project.id}/capabilities`, {
    headers: owner.headers,
    data: { capability: 'ai' },
  });
  expect(turnedOn.ok(), await turnedOn.text()).toBe(true);

  await test.step('the tab shows the built-in key and no tasks yet', async () => {
    await page.goto(`/projects/${project.id}/ai`);
    await expect(page.getByText('This site (built in)')).toBeVisible();
    await expect(page.getByText('No AI tasks yet', { exact: false })).toBeVisible();
    await expect(page.getByText('Pause AI on this site').first()).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-tab.png`, fullPage: true });
  });

  await test.step('a new key is shown once, then only by its prefix', async () => {
    await page.getByRole('button', { name: 'New key' }).click();
    await page.getByLabel('Name').fill('Zapier');
    await page.getByRole('button', { name: 'Create key' }).click();
    const field = page.getByLabel('Your new key');
    await expect(field).toHaveValue(/^opk_test_[A-Za-z0-9]{32}$/);
    const secret = await field.inputValue();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-key-created.png` });
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Zapier', { exact: true })).toBeVisible();
    await expect(page.getByText(secret)).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-tab-with-key.png`, fullPage: true });
    // The list shows names; the key's prefix, limit, pause and revoke open on click.
    await page.getByRole('button', { name: /Zapier/ }).click();
    await expect(page.getByText(`${secret.slice(0, 13)}…`)).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Pause this key' })).toBeVisible();
    await expect(page.getByText(secret)).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-key-detail.png`, fullPage: true });
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    await expect(page.getByText('This site (built in)')).toBeVisible();
  });

  await test.step('Chatbot keeps its own tab', async () => {
    await page.goto(`/projects/${project.id}/chatbot`);
    await expect(page.getByText('Chatbot is off')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn on Chatbot' })).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/chatbot-tab.png`, fullPage: true });
  });
});
