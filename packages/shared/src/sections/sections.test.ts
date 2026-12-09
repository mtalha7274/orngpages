import { describe, expect, it } from 'vitest';
import type { SiteSettings } from '../site-settings';
import { contentSchemaFor } from './define';
import { parseCtaTarget } from './primitives';
import { getSectionDefinition, SECTION_TYPES, SectionSchema } from './registry';

const hero = (overrides: Record<string, unknown> = {}, variant = 'centered') => ({
  id: 's1',
  order: 0,
  type: 'hero',
  variant,
  content: {
    headline: 'Sparkling pools, zero hassle',
    primaryCta: { label: 'Call now', target: 'tel:+15125550100' },
    ...overrides,
  },
});

describe('section registry', () => {
  it('covers the 12 V1 section types', () => {
    expect(SECTION_TYPES).toEqual([
      'announcement-bar',
      'navbar',
      'hero',
      'about',
      'services',
      'gallery',
      'testimonials',
      'cta-banner',
      'faq',
      'hours-location',
      'contact-form',
      'footer',
    ]);
  });

  it.each(SECTION_TYPES)('%s has a valid default variant and AI descriptions', (type) => {
    const definition = getSectionDefinition(type);
    expect(Object.keys(definition.variants)).toContain(definition.defaultVariant);
    expect(definition.aiDescription.length).toBeGreaterThan(10);
    for (const variant of Object.values(definition.variants)) {
      expect(variant.aiDescription.length).toBeGreaterThan(10);
    }
  });

  const minimal: SiteSettings = { businessName: 'Crystal Clear Pools', socials: {} };
  const full: SiteSettings = {
    businessName: 'Crystal Clear Pools',
    tagline: 'Sparkling pools, zero hassle',
    phone: '(512) 555-0100',
    serviceArea: 'Austin and Round Rock',
    address: {
      line1: '100 Main St',
      city: 'Austin',
      region: 'TX',
      postalCode: '78701',
      country: 'US',
    },
    socials: {},
  };

  it.each(
    SECTION_TYPES.flatMap((type) => [
      [type, 'minimal', minimal] as const,
      [type, 'full', full] as const,
    ]),
  )('%s default content is valid with %s settings', (type, _label, settings) => {
    const definition = getSectionDefinition(type);
    if (!definition.defaultContent) {
      return;
    }
    const schema = contentSchemaFor(definition, definition.defaultVariant);
    expect(schema.safeParse(definition.defaultContent(settings)).error).toBeUndefined();
  });
});

describe('SectionSchema', () => {
  it('parses a valid section and applies defaults', () => {
    const section = SectionSchema.parse(hero());
    expect(section).toMatchObject({
      type: 'hero',
      isVisible: true,
      content: { headlineSize: 'default' },
    });
  });

  it('rejects unknown variants', () => {
    expect(SectionSchema.safeParse(hero({}, 'diagonal')).error?.issues[0]?.path).toEqual([
      'variant',
    ]);
  });

  it('enforces variant-specific requirements', () => {
    const result = SectionSchema.safeParse(hero({}, 'split-image'));
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['content', 'image']]);
  });

  it('rejects HTML and over-length text', () => {
    expect(SectionSchema.safeParse(hero({ headline: '<script>alert(1)</script>' })).success).toBe(
      false,
    );
    expect(SectionSchema.safeParse(hero({ headline: '<b>Bold</b> claims' })).success).toBe(false);
    expect(SectionSchema.safeParse(hero({ headline: 'x'.repeat(81) })).success).toBe(false);
    expect(SectionSchema.safeParse(hero({ headline: 'Pools < $100 & more' })).success).toBe(true);
  });

  it('rejects unsafe call-to-action links', () => {
    expect(
      SectionSchema.safeParse(hero({ primaryCta: { label: 'Go', target: 'javascript:alert(1)' } }))
        .success,
    ).toBe(false);
    expect(
      SectionSchema.safeParse(
        hero({ primaryCta: { label: 'Go', target: 'http://insecure.example' } }),
      ).success,
    ).toBe(false);
  });
});

describe('parseCtaTarget', () => {
  it.each([
    ['section:abc-123', { kind: 'section', value: 'abc-123' }],
    ['section:@contact-form', { kind: 'section', value: '@contact-form' }],
    ['tel:+15125550100', { kind: 'tel', value: '+15125550100' }],
    ['mailto:hello@example.com', { kind: 'mailto', value: 'hello@example.com' }],
    ['https://book.example.com/pools', { kind: 'url', value: 'https://book.example.com/pools' }],
  ])('%s', (target, expected) => {
    expect(parseCtaTarget(target)).toEqual(expected);
  });

  it('rejects everything else', () => {
    expect(parseCtaTarget('javascript:alert(1)')).toBeNull();
    expect(parseCtaTarget('ftp://files.example')).toBeNull();
  });
});
