import type { Page } from 'playwright';

/**
 * J12 tier 1 (free, browser): what an owner does first in four of the apps, written from the fixtures' own labels and
 * their `app/seed.json` (03-platform.md 5.3). They need the sample data loaded by code (J4) and the preview signed in
 * as the seed's `$me` (J5), so `test/integration/app-set-browser.test.ts` keeps them pending until both land.
 *
 * The plan for the runner, following `test/integration/store-browser.test.ts`: a real `sites` instance with the App
 * API (Docker Postgres), each fixture saved through `CodeStoreService.applyEdits` onto its app look, the seed loaded
 * by J4's loader into the preview, the preview opened signed in as the demo member (J5's `previewSignIn`), then each
 * journey's steps in Chromium, then a reload to see the result stayed (it's in the database, not React state).
 */
export type Step =
  /** Open a page of the app. */
  | { go: string }
  /** This text is on screen (exact substring). */
  | { see: string }
  /** This text is not on screen. */
  | { notSee: string }
  /** Click the button or link with this accessible name. */
  | { click: string }
  /** Type into the field with this label. */
  | { fill: string; with: string }
  /** Reload: what the journey did must survive it. */
  | { reload: true };

export interface Journey {
  app: string;
  name: string;
  steps: Step[];
}

export const JOURNEYS: readonly Journey[] = [
  {
    app: 'dating',
    name: 'swipe, match and chat',
    steps: [
      // Seed: Ana and Chloe already like $me; Chloe and $me are matched with two messages.
      { go: '/' },
      { see: 'Ana, 27' },
      { click: 'Like' },
      { see: 'You and Ana like each other.' },
      { go: '/matches' },
      { see: 'Chloe' },
      { see: 'Ana' },
      { click: 'Chloe' },
      { see: 'Biscuit says hello' },
      { fill: 'Write a message', with: 'Saturday at 11?' },
      { click: 'Send' },
      { see: 'Saturday at 11?' },
      { reload: true },
      { see: 'Saturday at 11?' },
    ],
  },
  {
    app: 'kanban',
    name: 'add a card and move it along',
    steps: [
      { go: '/new' },
      { fill: 'Title', with: 'Book the van for Friday' },
      { click: 'Add card' },
      { see: 'Added to To do.' },
      { go: '/' },
      { see: 'Book the van for Friday' },
      // The first card in To do (the seed's "Order new shelving") moves to Doing and stays there after a reload.
      { click: 'Move right' },
      { reload: true },
      { see: 'Order new shelving' },
      { see: 'Book the van for Friday' },
    ],
  },
  {
    app: 'barber',
    name: 'pick a barber, a service and a free slot',
    steps: [
      { go: '/' },
      { click: 'Jay' },
      { click: 'Skin fade · 45 min' },
      { fill: 'Day', with: '2026-11-12' },
      // 10:30 is taken in the seed: its button is disabled; 11:00 is free for Jay.
      { click: '11:00' },
      { click: 'Book' },
      { see: '2026-11-12 at 11:00' },
      { go: '/bookings' },
      { see: '2026-11-12 at 11:00' },
      { reload: true },
      { see: '2026-11-12 at 11:00' },
    ],
  },
  {
    app: 'quiz',
    name: 'answer every question and see the score',
    steps: [
      { go: '/' },
      { see: 'Question 1 of 5' },
      { click: 'Chloroplast' },
      { click: 'Gravity' },
      { click: 'Mercury' },
      { click: 'Copper' },
      { click: 'A force' },
      { see: 'You got 5 of 5 right.' },
      { go: '/scores' },
      { see: '5 / 5' },
    ],
  },
];

/** Runs one journey's steps on a page already at the app's preview, signed in. */
export async function runJourney(page: Page, base: string, journey: Journey): Promise<void> {
  for (const step of journey.steps) {
    if ('go' in step) {
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await page.goto(`${base}${step.go}`);
    } else if ('see' in step) {
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await page.getByText(step.see, { exact: false }).first().waitFor({ timeout: 10_000 });
    } else if ('notSee' in step) {
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await page.getByText(step.notSee).first().waitFor({ state: 'detached', timeout: 10_000 });
    } else if ('click' in step) {
      const button = page.getByRole('button', { name: step.click });
      const link = page.getByRole('link', { name: step.click });
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await button.or(link).first().waitFor({ timeout: 10_000 });
      // A button wins over a link of the same name (the barber's "Book" submit, not the "Book" menu link).
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await ((await button.count()) > 0 ? button : link).first().click();
    } else if ('fill' in step) {
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await page.getByLabel(step.fill).or(page.getByPlaceholder(step.fill)).first().fill(step.with);
    } else {
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await page.reload();
    }
  }
}
