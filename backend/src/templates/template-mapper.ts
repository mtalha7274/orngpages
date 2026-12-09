import type { SiteTemplateSummary } from '@repo/shared';
import { MICROS_PER_CREDIT } from '@repo/shared/plans';
import type { SiteTemplateEntity } from '../database/entities';

export function toTemplateSummary(template: SiteTemplateEntity): SiteTemplateSummary {
  return {
    slug: template.slug,
    name: template.name,
    category: template.category,
    description: template.description,
    thumbnailUrl: template.thumbnailUrl,
    priceCredits: template.priceMicros / MICROS_PER_CREDIT,
    pages: template.pages,
  };
}
