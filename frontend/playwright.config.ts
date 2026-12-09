import { defineConfig, devices } from '@playwright/test';

/** The E2E stack runs on its own ports and database (`e2e/support/e2e-stack.sh`), next to `./run.sh dev`.
 * `E2E_DEV_STACK=1` runs the flows against a running `./run.sh dev` instead (its accounts land in the dev database;
 * never run the chat flows that way: the dev stack calls real models). */
export const E2E_DEV_STACK = process.env.E2E_DEV_STACK === '1';
export const E2E_APP_URL = E2E_DEV_STACK ? 'http://localhost:5180' : 'http://localhost:5280';
export const E2E_API_URL = E2E_DEV_STACK ? 'http://localhost:3010' : 'http://localhost:3100';
export const E2E_SITES_PORT = E2E_DEV_STACK ? 3001 : 3101;
/** The database the stack uses, for the few things only a test sets up directly (a plan, `support/api.ts`). */
export const E2E_DATABASE = E2E_DEV_STACK ? 'orngpages' : 'orngpages_e2e';
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [['html', { open: 'never' }], ['github']] : 'list',
  use: {
    baseURL: E2E_APP_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'] },
      // Flow suites run on desktop; phones cover the signed-out screens and the gallery.
      testIgnore: /flows\//,
    },
    { name: 'mobile-safari', use: { ...devices['iPhone 14'] }, testIgnore: /flows\// },
  ],
  webServer: E2E_DEV_STACK
    ? []
    : [
        {
          command: 'pnpm --filter @repo/backend build && bash e2e/support/e2e-stack.sh',
          url: `${E2E_API_URL}/api/v1/health`,
          reuseExistingServer: !isCI,
          timeout: 300_000,
        },
        {
          command: 'pnpm exec vite --mode dev',
          env: {
            APP_URL: E2E_APP_URL,
            API_URL: E2E_API_URL,
            SITES_PORT_PUBLIC: String(E2E_SITES_PORT),
          },
          url: E2E_APP_URL,
          reuseExistingServer: !isCI,
        },
      ],
});
