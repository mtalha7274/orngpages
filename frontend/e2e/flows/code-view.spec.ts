import { expect, type Page, test } from '@playwright/test';
import { ownerWithSite } from '../support/api';

/** CODE-EXPORT-PLAN CE8.5 (the old D5.2 flow): the Code view against the real API. No chat and no agent run: the
 * Unlock card and "See the code" are covered by their unit tests. */

const BADGE = `export default function Badge() {
  return <p className="eyebrow">Family run since 1998</p>;
}
`;

/** Replaces the open file's text in the editor, the way an owner would select all and paste. */
async function typeInEditor(page: Page, name: string, text: string) {
  const editor = page.getByRole('textbox', { name, exact: true });
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
}

async function savedContent(page: Page, projectId: string, path: string, token: string) {
  const response = await page.request.get(
    `/api/v1/projects/${projectId}/code/file?path=${encodeURIComponent(path)}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { content: string }).content;
}

test('the Code view edits, checks, protects and downloads the site', async ({ page }) => {
  test.setTimeout(120_000);
  const { owner, project } = await ownerWithSite(page, 'code');
  const hero = 'src/sections/Hero.tsx';
  const badge = 'src/sections/Badge.tsx';

  await test.step('a component is created, imported from a section and saved', async () => {
    await page.goto(`/projects/${project.id}/code?file=${encodeURIComponent(hero)}`);
    await expect(page.getByRole('textbox', { name: hero, exact: true })).toBeVisible();
    // The link is taken off the address once the file is open.
    await expect(page).not.toHaveURL(/[?&]file=/);

    // A new file goes next to the open one (src/sections) and is saved at once.
    await page.getByRole('button', { name: 'New file' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Badge');
    await page.getByRole('textbox', { name: 'Name' }).press('Enter');
    await expect(page.getByRole('textbox', { name: badge, exact: true })).toBeVisible();
    await expect(page.locator(`button[data-path="${badge}"]`)).toBeVisible();

    await typeInEditor(page, badge, BADGE);
    await page.locator(`button[data-path="${hero}"]`).click();
    const heroSource = await savedContent(page, project.id, hero, owner.token);
    await typeInEditor(
      page,
      hero,
      `import Badge from './Badge';\n${heroSource.replace(
        '<p className="eyebrow">Pool care in Austin</p>',
        '<Badge />',
      )}`,
    );
    await expect(page.getByLabel('unsaved')).toHaveCount(2);
    await page.getByRole('button', { name: 'Save 2 files' }).click();
    await expect(page.getByLabel('unsaved')).toHaveCount(0);
    expect(await savedContent(page, project.id, badge, owner.token)).toBe(BADGE);
  });

  await test.step("the sidebar's search and the path above the editor open files", async () => {
    await page.getByRole('button', { name: /^Go to file/ }).click();
    await page.getByRole('textbox', { name: 'Go to file' }).fill('sections/Badge');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: badge, exact: true })).toBeVisible();

    // A folder in the path lists what's in it; a file there opens.
    const path = page.getByRole('navigation', { name: 'File path' });
    await path.getByRole('button', { name: 'sections', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Hero.tsx', exact: true }).click();
    await expect(page.getByRole('textbox', { name: hero, exact: true })).toBeVisible();
    // The file lists its neighbours, by keyboard too.
    await path.getByRole('button', { name: 'Hero.tsx', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Badge.tsx', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
  });

  await test.step('the preview shows the new component', async () => {
    await page.getByRole('link', { name: 'Preview', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}(\\?|$)`));
    const preview = page.frameLocator('iframe[title]').first();
    await expect(preview.getByText('Family run since 1998')).toBeVisible({ timeout: 30_000 });
    await expect(preview.getByText('Pool care in Austin')).toHaveCount(0);
  });

  await test.step('broken code shows problems and nothing is saved', async () => {
    await page.getByRole('link', { name: 'Code', exact: true }).click();
    await page.locator(`button[data-path="${badge}"]`).click();
    await typeInEditor(
      page,
      badge,
      'export default function Badge() {\n  return <p className="eyebrow">Broken</span>;\n}\n',
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const problems = page.getByRole('alert').filter({ hasText: 'Not saved: fix these first' });
    await expect(problems).toBeVisible({ timeout: 30_000 });
    await expect(problems).toContainText(badge);
    // The draft stays for fixing; the saved file is the last good one.
    await expect(page.getByLabel('unsaved')).toHaveCount(1);
    expect(await savedContent(page, project.id, badge, owner.token)).toBe(BADGE);

    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await page
      .locator('[role="alertdialog"], [role="dialog"]')
      .getByRole('button', { name: 'Discard' })
      .click();
    await expect(page.getByLabel('unsaved')).toHaveCount(0);
  });

  await test.step('package.json is read-only', async () => {
    await page.locator('button[data-path="package.json"]').click();
    const editor = page.getByRole('textbox', { name: 'package.json, read-only', exact: true });
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('contenteditable', 'false');
    await expect(page.getByText(/read-only\. It describes how this project runs/)).toBeVisible();
    const before = await editor.textContent();
    await editor.click();
    await page.keyboard.insertText('typed');
    await expect(editor).toHaveText(before ?? '');
    await expect(page.getByLabel('unsaved')).toHaveCount(0);
  });

  await test.step('the Download dialog shows what the zip holds', async () => {
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Download your code' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("What's inside")).toBeVisible({ timeout: 60_000 });
    await expect(dialog).toContainText(/A React and TypeScript project built with Vite: \d+ files/);
    await expect(dialog.getByRole('button', { name: 'Download .zip' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  await test.step('a file locked from the AI says so, and stays editable', async () => {
    await page.locator(`button[data-path="${badge}"]`).click();
    await page.getByRole('button', { name: `Actions for ${badge}` }).click();
    await page.getByRole('menuitem', { name: 'Lock from the AI' }).click();
    await expect(page.getByText("The AI can read this file but won't change it.")).toBeVisible();
    const editor = page.getByRole('textbox', { name: `${badge}, locked from the AI`, exact: true });
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    const tree = await page.request.get(`/api/v1/projects/${project.id}/code`, {
      headers: owner.headers,
    });
    expect(((await tree.json()) as { lockedPaths: string[] }).lockedPaths).toContain(badge);
  });

  await test.step("the chat's deep link opens a file with its changes", async () => {
    await page.goto(`/projects/${project.id}/code?file=${encodeURIComponent(hero)}&changes=1`);
    await expect(page.getByRole('tab', { name: /Hero\.tsx/, selected: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide changes' })).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]file=/);
  });
});
