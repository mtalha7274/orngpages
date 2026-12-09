import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Edition } from '../src/edition/edition';
import { SELF_HOSTED } from '../src/edition/self-hosted';

/** What the hosted product adds to the test apps (`test/cloud/harness.ts`, in the private repo only). */
export interface HostedHarness {
  edition: Edition;
  /** Modules the api test app runs besides the core's (the hosted worker's ports). */
  apiImports: unknown[];
  /** Providers swapped for fakes (payments), a fresh set per test app. */
  overrides: () => [token: unknown, value: unknown][];
}

// A path in a variable: the public repo has no `cloud/` folder, and neither TypeScript nor the public tree's leak
// check (OPEN-SOURCE-PLAN OS3.4) should look for one there.
const HOSTED_HARNESS = './cloud/harness';

/** Whether test apps run the hosted product here: tests of hosted-only behaviour (credits, welcome credits) check it. */
export const HOSTED_TESTS =
  existsSync(join(__dirname, 'cloud/harness.ts')) && process.env.TEST_EDITION !== 'self-hosted';

let hosted: Promise<HostedHarness | null> | undefined;

function hostedHarness(): Promise<HostedHarness | null> {
  hosted ??= existsSync(join(__dirname, 'cloud/harness.ts'))
    ? (import(HOSTED_HARNESS) as Promise<{ HOSTED: HostedHarness }>).then((module) => module.HOSTED)
    : Promise.resolve(null);
  return hosted;
}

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
