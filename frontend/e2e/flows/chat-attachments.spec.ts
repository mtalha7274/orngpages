import { expect, test } from '@playwright/test';
import { ownerWithSite } from '../support/api';

const BRIEF = '# Blue Lagoon Pools\n\n## Prices\n\n- Weekly cleaning: $40\n';

/**
 * CHAT-ATTACHMENTS-PLAN FA11.4: a `.md` attached from the "+" menu shows as a chip, can be removed and attached again,
 * and goes with the message as `textFiles`. The submit request is answered here and never reaches the server, so no
 * model is called (this runs against the dev stack, which calls real models).
 */
test.describe('chat attachments', () => {
  test('a Markdown file from the Files menu is sent with the message', async ({ page }) => {
    const { project } = await ownerWithSite(page, 'attach');

    // Test-only: the message is answered as if the AI took it in, so nothing starts a run.
    await page.route('**/api/v1/projects/*/sessions/*/messages', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 202,
        json: { runId: null, disposition: 'steered', queuePosition: null },
      });
    });
    await page.route('**/api/v1/projects/*/sessions/*/stream**', (route) =>
      route.fulfill({ status: 204 }),
    );

    await page.goto(`/projects/${project.id}`);
    const composer = page.getByPlaceholder('Describe a change…');
    await expect(composer).toBeVisible();

    const attach = async () => {
      await page.getByRole('button', { name: 'Add images or files' }).click();
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('menuitem', { name: /Files/ }).click();
      // An empty MIME type, as Windows and iOS Files often report for `.md`: accepted by its extension.
      await (
        await chooser
      ).setFiles({
        name: 'brief.md',
        mimeType: '',
        buffer: Buffer.from(BRIEF),
      });
    };

    await attach();
    const chip = page.getByTestId('text-file-chip');
    await expect(chip).toContainText('brief.md');
    await expect(chip).toContainText('Markdown · 1 KB');

    await page.getByRole('button', { name: /^Remove brief\.md/ }).click();
    await expect(chip).toHaveCount(0);

    await attach();
    await expect(chip).toContainText('brief.md');

    await composer.fill('Use my brief');
    const submitted = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && /\/sessions\/[^/]+\/messages$/.test(request.url()),
    );
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const body = (await submitted).postDataJSON() as {
      message: {
        text: string;
        textFiles: { id: string; name: string; mediaType: string; text: string }[];
      };
    };
    expect(body.message.text).toBe('Use my brief');
    expect(body.message.textFiles).toEqual([
      { id: 'f1', name: 'brief.md', mediaType: 'text/markdown', text: BRIEF },
    ]);

    // The sent message shows the file as a chip.
    const log = page.getByRole('log', { name: 'Conversation with the AI' });
    await expect(log.getByRole('button', { name: /^Open brief\.md/ })).toBeVisible();
    await expect(chip).toHaveCount(0);
  });
});
