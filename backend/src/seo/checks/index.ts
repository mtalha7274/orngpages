import type { SeoFinding, SeoImpact } from '@repo/shared';
import { businessCheck } from './business.check';
import { contentCheck } from './content.check';
import { descriptionsCheck } from './descriptions.check';
import { linksCheck } from './links.check';
import { privacyCheck } from './privacy.check';
import { sharingCheck } from './sharing.check';
import { titlesCheck } from './titles.check';
import type { SeoCheck, SeoCheckInput } from './types';
import { visibilityCheck } from './visibility.check';

/** ANALYTICS-SEO-PLAN AS4.2: every check, in one list (a new check is one file and one line here). */
export const SEO_CHECKS: readonly SeoCheck[] = [
  visibilityCheck,
  titlesCheck,
  descriptionsCheck,
  contentCheck,
  businessCheck,
  sharingCheck,
  linksCheck,
  privacyCheck,
];

const ORDER: Record<SeoImpact, number> = { high: 0, medium: 1, low: 2 };

/** Every finding, most important first. */
export function runSeoChecks(input: SeoCheckInput): SeoFinding[] {
  return SEO_CHECKS.flatMap((check) => check.run(input)).toSorted(
    (a, b) => ORDER[a.impact] - ORDER[b.impact],
  );
}

export type { SeoCheckInput } from './types';
