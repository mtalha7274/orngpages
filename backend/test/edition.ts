import type { Edition } from '../src/edition/edition';
import { SELF_HOSTED } from '../src/edition/self-hosted';

/** What an edition outside the core adds to the test apps (the hosted product's harness). */
export interface HostedHarness {
  edition: Edition;
  /** Modules the api test app runs besides the core's (the hosted worker's ports). */
  apiImports: unknown[];
  /** Providers swapped for fakes (payments), a fresh set per test app. */
  overrides: () => [token: unknown, value: unknown][];
}

/**
 * A package that adds an edition (the hosted product, OPEN-SOURCE-PLAN OS3.6.1) names its harness module in
 * `TEST_HOSTED_HARNESS` (an absolute path, set by its vitest config); its tests then run the core's on its edition.
 */
const HOSTED_HARNESS = process.env.TEST_HOSTED_HARNESS;
let hosted: Promise<HostedHarness | null> | undefined;

function hostedHarness(): Promise<HostedHarness | null> {
  hosted ??= HOSTED_HARNESS
    ? (import(HOSTED_HARNESS) as Promise<{ HOSTED: HostedHarness }>).then((module) => module.HOSTED)
    : Promise.resolve(null);
  return hosted;
}

/** Whether test apps run the hosted product here: tests of hosted-only behaviour (credits, welcome credits) check it. */
export const HOSTED_TESTS = Boolean(HOSTED_HARNESS) && process.env.TEST_EDITION !== 'self-hosted';

/**
 * OPEN-SOURCE-PLAN OS3.7.3: which edition a test app runs. The hosted product where this checkout has it (the private
 * repo), unless a test asks for the core alone (`self-hosted`) or `TEST_EDITION=self-hosted` asks for it everywhere
 * (the private repo's tests run as the public repo's do); the core alone where there's no hosted product.
 */
export async function testEdition(
  choice?: 'cloud' | 'self-hosted',
): Promise<{ edition: Edition; hosted: HostedHarness | null }> {
  const wanted = choice ?? (process.env.TEST_EDITION === 'self-hosted' ? 'self-hosted' : 'cloud');
  const harness = wanted === 'cloud' ? await hostedHarness() : null;
  return harness
    ? { edition: harness.edition, hosted: harness }
    : { edition: SELF_HOSTED, hosted: null };
}
