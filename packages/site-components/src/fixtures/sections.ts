import {
  getSectionDefinition,
  SECTION_TYPES,
  SERVICE_ICONS,
  type Section,
  SectionSchema,
  type SectionType,
} from '@repo/shared';
import { FIXTURE_IMAGE_IDS } from './assets';

export const FIXTURE_KINDS = ['minimal', 'typical', 'max'] as const;
export type FixtureKind = (typeof FIXTURE_KINDS)[number];

/** Realistic text cut to exactly the field's maximum length. */
function text(max: number, seed = 'Crystal clear water every single week, '): string {
  return seed.repeat(Math.ceil(max / seed.length) + 1).slice(0, max);
}

const cta = (label = 'Get a free quote', target = 'section:@contact-form') => ({ label, target });
const image = (index: number) => ({
  assetId: FIXTURE_IMAGE_IDS[index % FIXTURE_IMAGE_IDS.length]!,
});
const times = <T>(count: number, build: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => build(index));

type Content = Record<string, unknown>;

const CONTENT: Record<SectionType, Record<FixtureKind, Content>> = {
  'announcement-bar': {
    minimal: { text: 'Now booking spring pool openings' },
    typical: { text: 'Spring special: 15% off your first cleaning', link: cta('Book now') },
    max: { text: text(120), link: cta(text(30)) },
  },
  navbar: {
    minimal: {},
    typical: { cta: cta('Call now', 'tel:+15125550100') },
    max: {
      autoLinks: false,
      links: times(6, (i) => cta(text(30 - i, `Link ${i} `), 'section:@services')),
      cta: cta(text(30)),
    },
  },
  hero: {
    minimal: { headline: 'Sparkling pools, zero hassle', primaryCta: cta() },
    typical: {
      eyebrow: 'Austin pool care',
      headline: 'Sparkling pools, zero hassle',
      subheadline: 'Weekly cleaning, repairs and openings from a local team that shows up on time.',
      headlineSize: 'large',
      primaryCta: cta(),
      secondaryCta: cta('Call (512) 555-0100', 'tel:+15125550100'),
      image: image(0),
    },
    max: {
      eyebrow: text(40),
      headline: text(80),
      subheadline: text(220),
      headlineSize: 'extra-large',
      primaryCta: cta(text(30)),
      secondaryCta: cta(text(30, 'Call us '), 'tel:+15125550100'),
      image: image(1),
    },
  },
  about: {
    minimal: { heading: 'About us', body: 'A local pool care company.' },
    typical: {
      heading: 'Family-owned since 2012',
      body: '**Crystal Clear Pools** started with one truck and a lot of chlorine.\n\n- Licensed and insured\n- The same technician every visit\n- [Read our reviews](https://www.yelp.com/biz/crystal-clear-pools)',
      image: image(2),
      highlights: [
        { label: 'Pools cleaned', value: '2,400+', isPlaceholder: true },
        { label: 'Years in Austin', value: '12' },
      ],
    },
    max: {
      heading: text(80),
      body: text(1200),
      image: image(3),
      highlights: times(4, (i) => ({
        label: text(40, `Highlight ${i} `),
        value: text(20, `${i}00 `),
      })),
    },
  },
  services: {
    minimal: { heading: 'What we do', items: [{ title: 'Weekly cleaning' }] },
    typical: {
      heading: 'What we do',
      intro: 'Everything your pool needs, from weekly care to full repairs.',
      items: [
        {
          title: 'Weekly cleaning',
          description: 'Skim, brush, vacuum and balance chemicals.',
          price: 'From $45/visit',
          icon: 'droplets',
        },
        {
          title: 'Equipment repair',
          description: 'Pumps, filters and heaters fixed fast.',
          price: 'From $95',
          icon: 'wrench',
        },
        {
          title: 'Openings & closings',
          description: 'Seasonal start-up and winterizing.',
          price: '$180',
          icon: 'calendar',
        },
        {
          title: 'Green pool rescue',
          description: 'From swamp to swimmable in days.',
          price: 'From $250',
          icon: 'sparkles',
        },
      ],
    },
    max: {
      heading: text(80),
      intro: text(240),
      items: times(12, (i) => ({
        title: text(60, `Service ${i} `),
        description: text(240),
        price: text(30, '$1,250 '),
        icon: SERVICE_ICONS[i % SERVICE_ICONS.length],
      })),
    },
  },
  gallery: {
    minimal: { images: [{ image: image(0) }] },
    typical: {
      heading: 'Recent work',
      images: times(6, (i) => ({
        image: image(i),
        caption: [
          'Weekly clean',
          'Evening glow',
          'Our crew',
          'Before & after',
          'Tile refresh',
          'New pump',
        ][i],
      })),
    },
    max: {
      heading: text(80),
      images: times(24, (i) => ({ image: image(i), caption: text(120, `Photo ${i} `) })),
    },
  },
  testimonials: {
    minimal: { heading: 'Reviews', items: [{ quote: 'Always on time.', author: 'Dana' }] },
    typical: {
      heading: 'What customers say',
      items: [
        {
          quote: 'Our pool has never looked better. They text before every visit.',
          author: 'Maria G.',
          detail: 'Round Rock',
          rating: 5,
        },
        {
          quote: 'Fixed our pump the same day we called.',
          author: 'Tom B.',
          detail: 'Austin',
          rating: 5,
        },
        {
          quote: 'Add a real review from a happy customer here.',
          author: 'Customer name',
          isPlaceholder: true,
        },
      ],
    },
    max: {
      heading: text(80),
      items: times(9, (i) => ({
        quote: text(400, `Review ${i} `),
        author: text(60, `Author ${i} `),
        detail: text(60),
        rating: (i % 5) + 1,
      })),
    },
  },
  'cta-banner': {
    minimal: { headline: 'Ready for a cleaner pool?', cta: cta() },
    typical: {
      headline: 'Ready for a cleaner pool?',
      body: 'Get a free quote in under a minute.',
      cta: cta(),
      image: image(1),
    },
    max: { headline: text(80), body: text(200), cta: cta(text(30)), image: image(4) },
  },
  faq: {
    minimal: { heading: 'FAQ', items: [{ question: 'Do you serve Round Rock?', answer: 'Yes.' }] },
    typical: {
      heading: 'Questions & answers',
      items: [
        { question: 'Which areas do you serve?', answer: 'Austin, Round Rock and Cedar Park.' },
        {
          question: 'Do I need to be home?',
          answer: 'No. We text you **before and after** every visit.',
        },
        {
          question: 'How do I pay?',
          answer: 'Card on file, billed monthly:\n\n- Visa\n- Mastercard\n- Amex',
        },
        { question: 'Is there a contract?', answer: 'No contracts. Cancel anytime.' },
      ],
    },
    max: {
      heading: text(80),
      items: times(15, (i) => ({ question: text(140, `Question ${i} `), answer: text(600) })),
    },
  },
  'hours-location': {
    minimal: { heading: 'Hours' },
    typical: { heading: 'Hours & location', showMap: true, showHours: true },
    max: { heading: text(80), showMap: true, showHours: true, serviceAreaText: text(160) },
  },
  'contact-form': {
    minimal: { heading: 'Contact us', formKey: 'contact' },
    typical: {
      heading: 'Get a free quote',
      intro: "Tell us about your pool and we'll reply within a day.",
      formKey: 'quote',
    },
    max: {
      heading: text(80),
      intro: text(240),
      formKey: 'quote-request-form',
      fields: { phone: 'required', message: 'optional' },
      submitLabel: text(30, 'Send '),
      successMessage: text(160),
    },
  },
  footer: {
    minimal: {},
    typical: {
      tagline: 'Sparkling pools, zero hassle',
      extraLinks: [cta('Privacy', 'https://crystalclear.example/privacy')],
      legalText: 'Licensed pool contractor #12345',
    },
    max: {
      tagline: text(120),
      extraLinks: times(6, (i) =>
        cta(text(30, `Link ${i} `), `https://crystalclear.example/page-${i}`),
      ),
      legalText: text(200),
    },
  },
};

/** Fill in what stricter variants require (a photo, a price) when a fixture doesn't have it. */
function forVariant(type: SectionType, variant: string, content: Content): Content {
  const needsImage =
    (type === 'hero' && variant !== 'centered') ||
    (type === 'about' && (variant === 'text-image' || variant === 'overlap')) ||
    (type === 'cta-banner' && variant !== 'solid');
  if (needsImage && !content.image) {
    return { ...content, image: image(0) };
  }
  if (type === 'services' && variant === 'price-list' && Array.isArray(content.items)) {
    return { ...content, items: content.items.map((item: Content) => ({ price: '$50', ...item })) };
  }
  return content;
}

export function buildFixtureSection(
  type: SectionType,
  variant: string,
  kind: FixtureKind,
  { id = `${type}-${variant}-${kind}`, order = 0 }: { id?: string; order?: number } = {},
): Section {
  return SectionSchema.parse({
    id,
    order,
    type,
    variant,
    content: forVariant(type, variant, CONTENT[type][kind]),
  });
}

export interface SectionFixture {
  name: string;
  type: SectionType;
  variant: string;
  kind: FixtureKind;
  section: Section;
}

export const SECTION_FIXTURES: readonly SectionFixture[] = SECTION_TYPES.flatMap((type) =>
  Object.keys(getSectionDefinition(type).variants).flatMap((variant) =>
    FIXTURE_KINDS.map((kind) => ({
      name: `${type}/${variant}/${kind}`,
      type,
      variant,
      kind,
      section: buildFixtureSection(type, variant, kind),
    })),
  ),
);

const DEMO_LAYOUT: ReadonlyArray<readonly [SectionType, string]> = [
  ['navbar', 'logo-left'],
  ['hero', 'split-image'],
  ['about', 'text-image'],
  ['services', 'cards'],
  ['gallery', 'grid'],
  ['testimonials', 'cards'],
  ['cta-banner', 'solid'],
  ['faq', 'accordion'],
  ['hours-location', 'map-card'],
  ['contact-form', 'with-details'],
  ['footer', 'columns'],
];

/** A complete, realistic page used by renderer tests, the dev gallery and Lighthouse checks. */
export const DEMO_PAGE_SECTIONS: readonly Section[] = DEMO_LAYOUT.map(([type, variant], order) =>
  buildFixtureSection(type, variant, 'typical', { id: `demo-${type}`, order }),
);
