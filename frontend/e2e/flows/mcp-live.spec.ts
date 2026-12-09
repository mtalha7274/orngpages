import { expect, test } from '@playwright/test';
import { E2E_API_URL } from '../../playwright.config';
import { connectApp, grantPlan, mcpTool, signUp } from '../support/api';

/**
 * MCP-FIRST-PLAN MF5.5: what a connected AI does shows on the owner's open screens without a reload: a project it
 * makes appears in "Your sites", and what it posts and changes appears in the project's changes timeline (MF11).
 */
test("a connected app's work shows live in the dashboard", async ({ page }) => {
  const owner = await signUp(page, 'mcp-live');
  grantPlan(owner.email);
  const token = connectApp(owner.email, 'Claude');

  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
  const created = await mcpTool(page.request, E2E_API_URL, token, 'create_project', {
    name: 'Coral Reef Pools',
  });
  const projectId = created.projectId as string;
  // No reload: the open list hears about it and opens the new project (MF3.8).
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
  // With the AI chat on, the timeline is a tab next to the chat; with it off, it's the panel itself.
  const tab = page.getByRole('tab', { name: 'Changes' });
  // The timeline's header shows the connected app's logo, named in its tooltip.
  const connected = page.getByTitle('Claude').first();
  await expect(connected.or(tab)).toBeVisible();
  if (await tab.isVisible()) await tab.click();
  await expect(connected).toBeVisible();

  await mcpTool(page.request, E2E_API_URL, token, 'post_message', {
    projectId,
    text: 'Starting on the home page.',
  });
  await expect(page.getByText('Starting on the home page.')).toBeVisible();

  await mcpTool(page.request, E2E_API_URL, token, 'write_file', {
    projectId,
    path: 'src/components/Note.tsx',
    content: 'export default function Note() {\n  return <p>Hi</p>;\n}\n',
    expectedSha: null,
  });
  // A card: what changed in plain words (a file no page uses is a shared part), with Undo.
  // Its first card (creating the project) ended with its reply; the change is a new card.
  const cards = page.getByRole('article', { name: "Claude's changes" });
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Starting on the home page.');
  const card = cards.last();
  await expect(card).toContainText('Shared parts (1 file)');
  await expect(card.getByRole('button', { name: 'Undo' })).toBeVisible();
});
