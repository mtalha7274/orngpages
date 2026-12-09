import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** EN9 "Crisp retail": white and near-black with one sunny highlight, Plus Jakarta Sans with Figtree, rounded cards and
 * product photos first. A three-photo hero mosaic, collection cards with big photos, a quiet "why shop with us" row
 * and a calm contact card. Clean and product-led, for shops, boutiques and anyone selling things they chose. */

const LAYOUT = `import type { ReactNode } from 'react';
import { Link, usePages, useSite } from '@orngpages/site-kit';
import { Menu } from 'lucide-react';

export default function Layout({ children }: { children: ReactNode }) {
  const { name, year } = useSite();
  const pages = usePages();
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main"
        className="sr-only rounded-md bg-foreground px-4 py-2 text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header data-section-id="header" className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="container grid h-16 grid-cols-[1fr_auto] items-center gap-6 md:grid-cols-[1fr_auto_1fr]">
          <Link to="/" className="min-w-0 truncate font-heading text-lg font-bold tracking-tight text-foreground no-underline">
            {name}
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="rounded-full px-4 py-2 text-sm font-medium text-muted-foreground no-underline transition hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="flex shrink-0 items-center justify-end gap-2 justify-self-end">
            <Link
              to="/#contact"
              className="hidden h-10 items-center rounded-button bg-primary px-5 text-sm font-semibold text-primary-foreground no-underline transition hover:opacity-90 md:inline-flex"
            >
              Get in touch
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full hover:bg-muted [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" />
              </summary>
              <nav aria-label="Mobile" className="absolute top-13 right-0 w-64 rounded-2xl border border-border bg-background p-2 shadow-xl">
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block rounded-xl px-3 py-2.5 font-medium text-foreground no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block rounded-xl bg-primary px-3 py-2.5 text-center font-semibold text-primary-foreground no-underline"
                >
                  Get in touch
                </Link>
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer data-section-id="footer" className="bg-muted">
        <div className="container space-y-12 py-16">
          <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
            <p className="max-w-md font-heading text-3xl font-bold tracking-tight text-balance md:text-4xl">{name}</p>
            <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
              {pages.map((page) => (
                <Link key={page.path} to={page.path} className="font-medium text-muted-foreground no-underline hover:text-foreground">
                  {page.label}
                </Link>
              ))}
            </nav>
          </div>
          <p className="border-t border-border pt-6 text-sm text-muted-foreground">
            © {year} {name}
          </p>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';
import { ArrowRight } from 'lucide-react';

export default function Hero() {
  return (
    <section data-section-id="hero">
      <div className="container grid gap-10 py-12 md:grid-cols-[1fr_1.2fr] md:items-center md:py-20 lg:gap-16">
        <div className="space-y-7">
          <p className="inline-flex rounded-full border border-border px-3 py-1 text-sm font-medium text-muted-foreground">
            {{type}}
          </p>
          <h1 className="font-heading text-4xl leading-[1.04] font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl">
            Good things,{' '}
            <span className="bg-[linear-gradient(transparent_62%,var(--brand-accent)_62%)] box-decoration-clone">
              chosen with care
            </span>
          </h1>
          <p className="max-w-md text-lg leading-relaxed text-muted-foreground">
            A small, considered range we are proud of. Have a look around, and if you have a question, just ask.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/#services"
              className="inline-flex h-12 items-center gap-2 rounded-button bg-primary px-6 font-semibold text-primary-foreground no-underline transition hover:opacity-90"
            >
              Browse the range <ArrowRight className="size-4" />
            </Link>
            <Link
              to="/#contact"
              className="inline-flex h-12 items-center rounded-button border border-border px-6 font-semibold text-foreground no-underline transition hover:bg-muted"
            >
              Ask a question
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 md:gap-4">
          <img
            src="{{photo.wide.0}}"
            alt="{{alt.0}}"
            className="row-span-2 h-full min-h-72 w-full rounded-2xl bg-muted object-cover"
          />
          <img src="{{photo.1}}" alt="{{alt.1}}" className="aspect-square w-full rounded-2xl bg-muted object-cover" />
          <img src="{{photo.2}}" alt="{{alt.2}}" className="aspect-square w-full rounded-2xl bg-muted object-cover" />
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `function Collection({ title, text, photo, alt }: { title: string; text: string; photo: string; alt: string }) {
  return (
    <div className="reveal group space-y-4">
      <div className="overflow-hidden rounded-2xl bg-muted">
        <img
          src={photo}
          alt={alt}
          className="aspect-[4/5] w-full object-cover transition duration-500 group-hover:scale-[1.03]"
        />
      </div>
      <div className="space-y-1">
        <h3 className="font-heading text-lg font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="py-16 md:py-24">
      <div className="container space-y-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h2 className="font-heading text-3xl font-bold tracking-tight text-balance md:text-4xl">Shop by collection</h2>
          <p className="max-w-sm text-muted-foreground">Start with a collection, or ask us and we will help you find it.</p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <Collection title="New in" text="The latest additions, picked this season." photo="{{photo.0}}" alt="{{alt.0}}" />
          <Collection
            title="Everyday favourites"
            text="The pieces people come back for again and again."
            photo="{{photo.1}}"
            alt="{{alt.1}}"
          />
          <Collection title="Gifts" text="Thoughtful finds for the people you care about." photo="{{photo.2}}" alt="{{alt.2}}" />
        </div>
      </div>
    </section>
  );
}
`;

const ABOUT = `import { HandHeart, MessageCircle, Package } from 'lucide-react';

const reasons = [
  { icon: HandHeart, title: 'Chosen by hand', text: 'Every piece earns its place. If we would not use it, we do not sell it.' },
  { icon: MessageCircle, title: 'Real advice', text: 'Not sure what suits you? Ask and we will help you choose.' },
  { icon: Package, title: 'Packed with care', text: 'Everything is checked and wrapped properly, every time.' },
];

export default function About() {
  return (
    <section data-section-id="about" id="about" className="py-16 md:py-24">
      <div className="container">
        <div className="grid gap-10 rounded-3xl bg-muted p-6 md:grid-cols-[1fr_1.2fr] md:items-center md:p-12 lg:gap-16">
          <img
            src="{{photo.3}}"
            alt="{{alt.3}}"
            className="aspect-[4/3] w-full rounded-2xl object-cover"
          />
          <div className="space-y-8">
            <div className="space-y-3">
              <p className="text-sm font-semibold text-muted-foreground">Why shop with us</p>
              <h2 className="font-heading text-3xl font-bold tracking-tight text-balance md:text-4xl">
                A shop we would want to shop in
              </h2>
            </div>
            <ul className="space-y-5">
              {reasons.map((reason) => (
                <li key={reason.title} className="reveal flex gap-4">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-background">
                    <reason.icon className="size-5" />
                  </span>
                  <div className="space-y-1">
                    <h3 className="font-semibold">{reason.title}</h3>
                    <p className="text-muted-foreground">{reason.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Browse', text: 'Have a look through the range and save what catches your eye.' },
  { title: 'Ask or order', text: 'Questions about sizes, colours or stock? Send us a message.' },
  { title: 'Enjoy it', text: 'We get it ready for you, carefully, and we are here if you need us after.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="border-y border-border py-16 md:py-24">
      <div className="container grid gap-10 md:grid-cols-[1fr_2fr]">
        <h2 className="font-heading text-3xl font-bold tracking-tight text-balance md:text-4xl">Easy from start to finish</h2>
        <ol className="grid gap-8 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal space-y-3">
              <span className="flex size-10 items-center justify-center rounded-full bg-brand-accent font-heading font-bold text-foreground">
                {index + 1}
              </span>
              <h3 className="font-heading text-lg font-semibold">{step.title}</h3>
              <p className="text-muted-foreground">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
`;

const CONTACT = `import { LeadForm } from '@orngpages/site-kit';

export default function Contact() {
  return (
    <section data-section-id="contact" id="contact" className="py-16 md:py-24">
      <div className="container">
        <div className="grid gap-10 rounded-3xl border border-border p-6 md:grid-cols-2 md:p-12 lg:gap-16">
          <div className="space-y-4">
            <h2 className="font-heading text-3xl font-bold tracking-tight text-balance md:text-4xl">
              Questions? We are happy to help.
            </h2>
            <p className="max-w-md leading-relaxed text-muted-foreground">
              Ask about a product, a gift idea or anything else. A real person reads every message and replies.
            </p>
          </div>
          <LeadForm formKey="contact" submitLabel="Send message" />
        </div>
      </div>
    </section>
  );
}
`;

export const CRISP_RETAIL: DesignPack = {
  id: 'crisp-retail',
  name: 'Crisp retail',
  kind: 'website',
  feel: 'soft',
  direction: 'crisp retail',
  description:
    'White and near-black with one sunny yellow used as a highlighter under a headline word and on step numbers, Plus Jakarta Sans headings with Figtree text, rounded cards and pill navigation. A three-photo product mosaic hero, collection cards with tall photos that zoom softly on hover, a soft grey "why shop with us" panel with icons, a quiet three-step row and an outlined contact card.',
  fits: [
    'crisp',
    'sleek',
    'clothing',
    'clothes',
    'apparel',
    'streetwear',
    'sneaker*',
    'shoe',
    'trainers',
    'gift*',
    'homeware*',
    'furniture',
    'decor',
    'lifestyle',
    'concept store',
    'gadget*',
    'electronics',
    'phone case*',
    'accessor*',
    'stationery',
    'merch*',
    'bike shop',
    'outdoor gear',
    'kit',
    'parts',
  ],
  theme: {
    preset: 'crisp-retail',
    colors: {
      primary: '#18181b',
      primaryForeground: '#ffffff',
      secondary: '#2f4a3a',
      accent: '#f3d34a',
      background: '#ffffff',
      surface: '#f4f4f1',
      foreground: '#18181b',
      muted: '#5b5b62',
      border: '#e6e6e2',
    },
    fonts: { heading: 'plus-jakarta-sans', body: 'figtree' },
    radius: 'md',
    buttonStyle: 'pill',
    density: 'comfortable',
  },
  photoQueries: ['product flat lay minimal', 'boutique shop interior'],
  files: {},
};

/** This look's header, footer and sections, as blocks (`code/blocks`). */
export const CRISP_RETAIL_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'bg-muted py-16 md:py-24',
    headingClass: 'font-heading text-3xl font-bold tracking-tight md:text-4xl',
    eyebrowClass: 'text-sm font-semibold text-muted-foreground',
  }),
  contact: CONTACT,
};
