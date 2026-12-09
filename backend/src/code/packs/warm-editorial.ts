import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** BQ4.2 "Warm editorial": a paper base, a serif display face with upright emphasis in terracotta, soft corners. An editorial hero
 * with an offset photo, a pull quote in the business's own voice, a two-column services list and generous margins.
 * Crafted and human, for makers, food, wellness and anything personal. */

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
      <header data-section-id="header" className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="container flex h-20 items-center gap-8">
          <Link to="/" className="min-w-0 truncate font-heading text-2xl font-semibold text-foreground no-underline">
            {name}
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-8 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="text-[0.95rem] text-muted-foreground no-underline decoration-primary underline-offset-8 hover:text-foreground hover:underline aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-4 text-sm md:ml-0">
            <Link
              to="/#contact"
              className="hidden rounded-button border border-foreground px-5 py-2.5 text-sm font-medium text-foreground no-underline transition hover:bg-foreground hover:text-background md:inline-flex"
            >
              Get in touch
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full border border-border [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" />
              </summary>
              <nav
                aria-label="Mobile"
                className="absolute top-14 right-0 w-60 rounded-xl border border-border bg-card p-2 shadow-lg"
              >
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block rounded-lg px-3 py-2.5 text-foreground no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block rounded-lg bg-primary px-3 py-2.5 text-center font-medium text-primary-foreground no-underline"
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
      <footer data-section-id="footer" className="border-t border-border bg-card">
        <div className="container grid gap-8 py-14 md:grid-cols-3 md:items-end">
          <p className="font-heading text-3xl">{name}</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            {pages.map((page) => (
              <Link key={page.path} to={page.path} className="text-muted-foreground no-underline hover:text-foreground">
                {page.label}
              </Link>
            ))}
          </nav>
          <p className="text-sm text-muted-foreground md:text-right">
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
    <section data-section-id="hero" className="overflow-hidden">
      <div className="container grid items-center gap-14 py-16 md:grid-cols-12 md:py-24">
        <div className="space-y-8 md:col-span-6">
          <p className="text-sm tracking-[0.2em] text-primary uppercase">{{type}}</p>
          <h1 className="font-heading text-4xl leading-[1.05] font-medium tracking-tight text-balance sm:text-5xl md:text-7xl">
            Made with care, <em className="text-primary not-italic">for you.</em>
          </h1>
          <p className="max-w-lg text-lg leading-relaxed text-muted-foreground">
            Thoughtful work from people who love what they do. We take the time to understand what you want, then do
            it beautifully.
          </p>
          <div className="flex flex-wrap items-center gap-6">
            <Link
              to="/#contact"
              className="inline-flex h-12 items-center gap-2 rounded-button bg-primary px-7 font-medium text-primary-foreground no-underline transition hover:brightness-95"
            >
              Get in touch <ArrowRight className="size-4" />
            </Link>
            <Link to="/#about" className="font-medium text-foreground underline decoration-primary underline-offset-8">
              Our story
            </Link>
          </div>
        </div>
        <div className="relative md:col-span-6">
          <div className="absolute -top-6 -right-6 -z-0 hidden h-full w-4/5 rounded-[1.5rem] bg-brand-secondary/15 md:block" />
          <img
            src="{{photo.wide.0}}"
            alt="{{alt.0}}"
            className="relative aspect-[4/5] w-full rounded-[1.5rem] object-cover md:ml-auto md:w-[88%]"
          />
          <img
            src="{{photo.2}}"
            alt="{{alt.2}}"
            className="absolute -bottom-10 -left-4 hidden aspect-square w-2/5 rounded-[1.25rem] border-8 border-background object-cover shadow-xl md:block"
          />
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `const services = [
  { title: 'A first conversation', text: 'We listen, ask the right questions and suggest what would suit you best.' },
  { title: 'The full experience', text: 'Every detail handled with care, from the first step to the last.' },
  { title: 'Something regular', text: 'A rhythm that fits your life, with the same care every time.' },
  { title: 'Made to measure', text: 'Something specific in mind? Tell us and we will make it happen.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="border-y border-border bg-card py-20 md:py-28">
      <div className="container space-y-14">
        <div className="mx-auto max-w-2xl space-y-4 text-center">
          <p className="text-sm tracking-[0.2em] text-primary uppercase">What we offer</p>
          <h2 className="font-heading text-4xl font-medium tracking-tight text-balance md:text-5xl">
            Simple, honest and <em className="text-primary not-italic">beautifully done</em>
          </h2>
        </div>
        <div className="grid gap-x-16 gap-y-2 md:grid-cols-2">
          {services.map((service) => (
            <div key={service.title} className="reveal space-y-2 border-t border-border py-8">
              <h3 className="font-heading text-2xl font-medium">{service.title}</h3>
              <p className="leading-relaxed text-muted-foreground">{service.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const ABOUT = `export default function About() {
  return (
    <section data-section-id="about" id="about" className="py-20 md:py-32">
      <div className="container grid items-center gap-14 md:grid-cols-12">
        <img
          src="{{photo.1}}"
          alt="{{alt.1}}"
          className="aspect-[3/4] w-full rounded-[1.5rem] object-cover md:col-span-5"
        />
        <div className="space-y-10 md:col-span-6 md:col-start-7">
          <p className="text-sm tracking-[0.2em] text-primary uppercase">Our story</p>
          <blockquote className="font-heading text-3xl leading-snug font-medium text-balance md:text-4xl">
            <span className="text-6xl leading-none text-primary">“</span>
            We started because we believed it could be done better, with more care and more heart. That is still why
            we do it.
          </blockquote>
          <p className="max-w-lg leading-relaxed text-muted-foreground">
            Every client is different, so every job starts with listening. Then we put everything we know into
            getting it right, and we are not done until you are delighted.
          </p>
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Say hello', text: 'Send a message. Tell us a little about what you have in mind.' },
  { title: 'We plan it together', text: 'We suggest the best way to do it and agree the details and price.' },
  { title: 'Enjoy the result', text: 'We take care of everything, with the same care every time.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="bg-foreground py-20 text-background md:py-28">
      <div className="container space-y-14">
        <h2 className="max-w-xl font-heading text-4xl font-medium tracking-tight text-balance md:text-5xl">
          How we <em className="not-italic underline decoration-primary decoration-2 underline-offset-8">work</em>
        </h2>
        <ol className="grid gap-10 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal space-y-3">
              <span className="font-heading text-5xl text-background/60">{index + 1}.</span>
              <h3 className="font-heading text-2xl">{step.title}</h3>
              <p className="leading-relaxed text-background/70">{step.text}</p>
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
    <section data-section-id="contact" id="contact" className="py-20 md:py-28">
      <div className="container grid gap-14 md:grid-cols-12">
        <div className="space-y-6 md:col-span-5">
          <p className="text-sm tracking-[0.2em] text-primary uppercase">Get in touch</p>
          <h2 className="font-heading text-4xl font-medium tracking-tight text-balance md:text-5xl">
            We would love to <em className="text-primary not-italic">hear from you</em>
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            Tell us what you are looking for and we will get back to you personally.
          </p>
        </div>
        <div className="rounded-[1.5rem] border border-border bg-card p-6 md:col-span-6 md:col-start-7 md:p-10">
          <LeadForm formKey="contact" submitLabel="Send message" />
        </div>
      </div>
    </section>
  );
}
`;

export const WARM_EDITORIAL: DesignPack = {
  id: 'warm-editorial',
  name: 'Warm editorial',
  kind: 'website',
  feel: 'soft',
  direction: 'warm editorial',
  description:
    'A warm paper base with terracotta and olive, Newsreader for headings (emphasis in terracotta, never italic) and Work Sans for text, soft rounded corners. An editorial split hero with overlapping offset photos, a centred services intro over a two-column list, a pull quote in the business’s own voice, and a dark "how we work" band.',
  fits: [
    'warm',
    'cozy',
    'cosy',
    'family',
    'story',
    'heritage',
    'tradition*',
    'rustic',
    'cafe',
    'coffee',
    'bakery',
    'italian',
    'food',
    'kitchen',
    'wine*',
    'brew*',
    'florist',
    'flower',
    'farm*',
    'artisan',
    'handmade',
    'hand-poured',
    'candle',
    'pottery',
    'ceramic',
    'bookshop',
    'bed and breakfast',
    'catering',
    'deli',
    'cake*',
    'cupcake*',
    'cookie*',
    'chocolate*',
    'patisserie',
    'bread',
    'honey',
    'jam',
    'preserves',
    'soap*',
    'tea',
    'knit*',
    'yarn',
  ],
  theme: {
    preset: 'warm-editorial',
    colors: {
      primary: '#a8432a',
      primaryForeground: '#fffaf3',
      secondary: '#5f6b3a',
      accent: '#c98b2b',
      background: '#faf6ef',
      surface: '#f2ebdf',
      foreground: '#2b2420',
      muted: '#6b5f55',
      border: '#e3d9c8',
    },
    fonts: { heading: 'newsreader', body: 'work-sans' },
    radius: 'md',
    buttonStyle: 'pill',
    density: 'airy',
  },
  photoQueries: ['warm natural light craft', 'cozy interior details'],
  files: {},
};

/** PROTOTYPE-QUALITY-PLAN PQ5.2: this look's header, footer and sections, as blocks (`code/blocks`). */
export const WARM_EDITORIAL_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'border-t border-border bg-card py-20 md:py-28',
    headingClass: 'font-heading text-4xl font-medium tracking-tight md:text-5xl',
    eyebrowClass: 'text-sm tracking-[0.2em] text-primary uppercase',
  }),
  contact: CONTACT,
};
