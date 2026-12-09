/**
 * BUILDER-QUALITY-PLAN BQ11.9: a test that needs Chromium. Locally a missing browser skips it with a warning; in CI
 * (`CI=true`) it fails, so a deploy never passes on checks that didn't run.
 */
export function browserRan<T>(checks: T | null | undefined, what: string): checks is T {
  // Chromium started but no page could be checked (`site_check.failed` in the log): a failure, not a crash later on.
  if (Array.isArray(checks) && checks.length === 0) {
    throw new Error(
      `${what}: the browser started but checked no page (see site_check.failed in the log).`,
    );
  }
  if (checks) {
    return true;
  }
  if (process.env.CI) {
    throw new Error(
      `${what}: Chromium didn't start. CI must install it (pnpm --filter @repo/backend exec playwright install --with-deps chromium).`,
    );
  }
  console.warn(`${what}: skipped, Chromium didn't start (pnpm exec playwright install chromium).`);
  return false;
}
