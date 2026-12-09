import {
  getSectionDefinition,
  type IntakeDraft,
  meetsAA,
  normalizeSocialLink,
  type RenderAsset,
  type Section,
  SectionSchema,
  type SectionType,
  SERVICE_ICONS,
  type SiteSettings,
  SiteSettingsSchema,
  type SitePreview,
} from '@repo/shared';
import { THEME_PRESETS, type ThemePreset } from '@repo/shared/theme-presets';
import { FIXTURE_ASSETS, FIXTURE_IMAGE_IDS } from '@repo/site-components/fixtures';
import type { MockDb } from './db';

interface MockLayout {
  title: string;
  rationale: string;
  sections: ReadonlyArray<readonly [SectionType, string]>;
}

export const MOCK_LAYOUTS: readonly MockLayout[] = [
  {
    title: 'Clean & Trustworthy',
    rationale:
      'A calm, professional look that puts your phone number and services front and center.',
    sections: [
      ['navbar', 'logo-left'],
      ['hero', 'split-image'],
      ['services', 'cards'],
      ['about', 'story'],
      ['testimonials', 'cards'],
      ['cta-banner', 'solid'],
      ['contact-form', 'with-details'],
      ['footer', 'columns'],
    ],
  },
  {
    title: 'Bold & Local',
    rationale:
      'A big photo up top and a gallery of your work, so visitors see what you do right away.',
    sections: [
      ['navbar', 'logo-left'],
      ['hero', 'image-background'],
      ['services', 'list'],
      ['gallery', 'grid'],
      ['faq', 'accordion'],
      ['contact-form', 'simple'],
      ['footer', 'simple'],
    ],
  },
  {
    title: 'Simple & Modern',
    rationale: 'Plenty of white space and a short story about you. Easy to read on a phone.',
    sections: [
      ['navbar', 'centered'],
      ['hero', 'centered'],
      ['about', 'story'],
      ['services', 'cards'],
      ['hours-location', 'simple'],
      ['contact-form', 'simple'],
      ['footer', 'simple'],
    ],
  },
];

function rankPresets(answers: IntakeDraft): ThemePreset[] {
  const score = (preset: ThemePreset) =>
    (typeof answers.businessType === 'string' && preset.businessTypes.includes(answers.businessType)
      ? 5
      : 0) +
    (answers.vibe ?? []).filter((vibe) => preset.vibes.includes(vibe)).length * 2;
  return THEME_PRESETS.toSorted((a, b) => score(b) - score(a));
}

/** Keeps only the business details that pass the real schema, so previews never contain invalid data. */
export function siteSettingsFromIntake(answers: IntakeDraft, logo?: RenderAsset): SiteSettings {
  const socials: Record<string, string> = {};
  for (const [network, value] of Object.entries(answers.socials ?? {})) {
    const url = value ? normalizeSocialLink(network as 'instagram', value) : null;
    if (url) {
      socials[network] = url;
    }
  }
  const candidate: Record<string, unknown> = {
    businessName: answers.businessName?.trim() || 'Your business',
    phone: answers.contact?.phone || undefined,
    email: answers.contact?.email || undefined,
    address: answers.contact?.address,
    serviceArea: answers.serviceArea || undefined,
    logo: logo ? { assetId: logo.id } : undefined,
    socials,
  };
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const result = SiteSettingsSchema.safeParse(candidate);
    if (result.success) {
      return result.data;
    }
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && key !== 'businessName') {
        delete candidate[key];
      }
    }
  }
  return { businessName: 'Your business', socials: {} };
}

function customizeContent(
  type: SectionType,
  variant: string,
  content: Record<string, unknown>,
  answers: IntakeDraft,
  rank: number,
) {
  const image = { assetId: FIXTURE_IMAGE_IDS[rank % FIXTURE_IMAGE_IDS.length]! };
  switch (type) {
    case 'hero':
      return {
        ...content,
        ...(answers.description ? { subheadline: answers.description } : {}),
        ...(variant === 'centered' ? {} : { image }),
      };
    case 'services': {
      const services = (answers.services ?? []).slice(0, 12);
      return services.length > 0
        ? {
            ...content,
            items: services.map((title, index) => ({
              title,
              icon: SERVICE_ICONS[index % SERVICE_ICONS.length],
            })),
          }
        : content;
    }
    case 'about':
      return answers.description ? { ...content, body: answers.description } : content;
    case 'gallery':
      return {
        heading: 'Recent work',
        images: FIXTURE_IMAGE_IDS.map((assetId) => ({ image: { assetId } })),
      };
    default:
      return content;
  }
}

export interface MockDraft {
  title: string;
  rationale: string;
  preview: SitePreview;
}

export function buildMockDraft(
  db: MockDb,
  answers: IntakeDraft,
  { rank, batchId, layoutOffset = 0 }: { rank: number; batchId: string; layoutOffset?: number },
): MockDraft {
  const layout = MOCK_LAYOUTS[(rank + layoutOffset) % MOCK_LAYOUTS.length]!;
  const preset = rankPresets(answers)[rank % THEME_PRESETS.length]!;
  const theme = structuredClone(preset.theme);
  const brandColor = Array.isArray(answers.brandColors) ? answers.brandColors[0] : undefined;
  if (
    brandColor &&
    meetsAA(theme.colors.primaryForeground, brandColor) &&
    meetsAA(brandColor, theme.colors.background)
  ) {
    theme.colors.primary = brandColor.toLowerCase();
  }

  const logoAsset = answers.logoAssetId ? db.assets[answers.logoAssetId] : undefined;
  const logo: RenderAsset | undefined = logoAsset?.url
    ? {
        id: logoAsset.id,
        url: logoAsset.url,
        alt: logoAsset.alt ?? '',
        width: logoAsset.width ?? 512,
        height: logoAsset.height ?? 512,
        variants: [],
      }
    : undefined;
  const siteSettings = siteSettingsFromIntake(answers, logo);

  const sections: Section[] = layout.sections.map(([type, variant], order) => {
    const definition = getSectionDefinition(type);
    const base = (definition.defaultContent?.(siteSettings) ?? {}) as Record<string, unknown>;
    return SectionSchema.parse({
      id: `${batchId}-${rank}-${order}`,
      order,
      type,
      variant,
      content: customizeContent(type, variant, base, answers, rank),
    });
  });

  return {
    title: `${layout.title} · ${preset.name}`,
    rationale: layout.rationale,
    preview: {
      theme,
      siteSettings,
      seo: {},
      sections,
      assets: { ...FIXTURE_ASSETS, ...(logo ? { [logo.id]: logo } : {}) },
    },
  };
}
