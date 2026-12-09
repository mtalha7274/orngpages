import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** BQ4.2 "Bold dark": a near-black base, one electric lime, a heavy grotesk set big and uppercase, square-ish corners.
 * A statement hero, a keyword strip, a numbered service index and a full-width photo band. Confident and loud. */

const LAYOUT = `import type { ReactNode } from 'react';
import { Link, usePages, useSite } from '@orngpages/site-kit';
import { ArrowUpRight, Menu } from 'lucide-react';

export default function Layout({ children }: { children: ReactNode }) {
  const { name, year } = useSite();
  const pages = usePages();
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main"
        className="sr-only bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header data-section-id="header" className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="container flex h-16 items-center gap-8">
          <Link
            to="/"
            className="min-w-0 truncate font-heading text-lg font-bold tracking-tight text-foreground uppercase no-underline"
          >
            {name}
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-8 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="text-sm font-medium tracking-wide text-muted-foreground uppercase no-underline transition-colors hover:text-primary aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-3 text-sm md:ml-0">
            <Link
              to="/#contact"
              className="hidden items-center gap-1.5 rounded-button bg-primary px-4 py-2 text-sm font-bold text-primary-foreground uppercase no-underline transition hover:brightness-110 md:inline-flex"
            >
              Book now <ArrowUpRight className="size-4" />
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-button border border-border [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" />
              </summary>
              <nav
                aria-label="Mobile"
                className="absolute top-14 right-0 w-60 border border-border bg-card p-2 shadow-2xl"
              >
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block px-3 py-3 text-sm font-semibold text-foreground uppercase no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block bg-primary px-3 py-3 text-center text-sm font-bold text-primary-foreground uppercase no-underline"
                >
                  Book now
                </Link>
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer data-section-id="footer" className="border-t border-border">
        <div className="container grid gap-10 py-14 md:grid-cols-[2fr_1fr]">
          <p className="font-heading text-4xl leading-none font-bold tracking-tight uppercase md:text-6xl">
            {name}
          </p>
          <div className="flex flex-col justify-between gap-6">
            <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm uppercase">
              {pages.map((page) => (
                <Link
                  key={page.path}
                  to={page.path}
                  className="text-muted-foreground no-underline hover:text-primary"
                >
                  {page.label}
                </Link>
              ))}
            </nav>
            <p className="text-sm text-muted-foreground">
              © {year} {name}
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';
import { ArrowUpRight } from 'lucide-react';

const words = ['Fast', 'Reliable', 'Local', 'Honest prices', 'Done right'];

export default function Hero() {
  return (
    <section data-section-id="hero" className="overflow-hidden">
      <div className="container space-y-10 pt-16 pb-12 md:pt-24">
        <p className="inline-flex items-center gap-2 text-sm font-semibold tracking-widest text-primary uppercase">
          <span className="size-2 rounded-full bg-primary" /> {{type}}
        </p>
        <h1 className="font-heading text-5xl leading-[0.9] font-bold tracking-tighter uppercase sm:text-7xl md:text-8xl lg:text-9xl">
          No fuss.
          <br />
          <span className="text-primary">Just results.</span>
        </h1>
        <div className="grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
          <p className="max-w-xl text-lg text-muted-foreground md:text-xl">
            Serious about the work, easy to deal with. Tell us what you need and get a straight answer and a fair
            price.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/#contact"
              className="inline-flex h-14 items-center gap-2 rounded-button bg-primary px-8 text-base font-bold text-primary-foreground uppercase no-underline transition hover:brightness-110"
            >
              Get a quote <ArrowUpRight className="size-5" />
            </Link>
            <Link
              to="/#services"
              className="inline-flex h-14 items-center rounded-button border border-border px-8 text-base font-bold text-foreground uppercase no-underline transition hover:border-primary hover:text-primary"
            >
              Services
            </Link>
          </div>
        </div>
      </div>
      <div className="border-y border-border bg-primary py-4 text-primary-foreground">
        <ul className="container flex flex-wrap items-center gap-x-10 gap-y-2 font-heading text-lg font-bold tracking-tight uppercase md:text-2xl">
          {words.map((word) => (
            <li key={word} className="flex items-center gap-10">
              {word} <span aria-hidden className="text-primary-foreground/50">✳</span>
            </li>
          ))}
        </ul>
      </div>
      <img
        src="{{photo.wide.0}}"
        alt="{{alt.0}}"
        className="h-[55vh] min-h-80 w-full object-cover grayscale-[30%]"
      />
    </section>
  );
}
`;

const SERVICES = `import { Link } from '@orngpages/site-kit';
import { ArrowUpRight } from 'lucide-react';

const services = [
  { title: 'Assessment', text: 'We look at the job, answer your questions and give you a fixed price.' },
  { title: 'The full job', text: 'Everything done start to finish, to a standard you will notice.' },
  { title: 'Regular service', text: 'A schedule that suits you, so it never gets out of hand.' },
  { title: 'Repairs', text: 'We find what is wrong and fix it properly the first time.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="py-20 md:py-28">
      <div className="container grid gap-12 md:grid-cols-[1fr_2fr]">
        <div className="space-y-4 md:sticky md:top-28 md:self-start">
          <p className="text-sm font-semibold tracking-widest text-primary uppercase">Services</p>
          <h2 className="font-heading text-5xl leading-none font-bold tracking-tighter uppercase md:text-6xl">
            What we do
          </h2>
        </div>
        <ol className="border-t border-border">
          {services.map((service, index) => (
            <li key={service.title} className="reveal group border-b border-border">
              <Link
                to="/#contact"
                className="grid grid-cols-[auto_1fr_auto] items-start gap-6 py-8 text-foreground no-underline md:py-10"
              >
                <span className="font-heading text-sm font-bold text-muted-foreground tabular-nums">
                  0{index + 1}
                </span>
                <span className="space-y-2">
                  <span className="block font-heading text-3xl font-bold tracking-tight uppercase transition-colors group-hover:text-primary md:text-4xl">
                    {service.title}
                  </span>
                  <span className="block max-w-md text-muted-foreground">{service.text}</span>
                </span>
                <ArrowUpRight className="size-7 text-muted-foreground transition group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-primary" />
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
`;

const ABOUT = `export default function About() {
  return (
    <section data-section-id="about" id="about" className="border-t border-border bg-card py-20 md:py-28">
      <div className="container grid items-center gap-12 md:grid-cols-2 lg:gap-20">
        <div className="space-y-6">
          <p className="text-sm font-semibold tracking-widest text-primary uppercase">About</p>
          <h2 className="font-heading text-5xl leading-none font-bold tracking-tighter uppercase md:text-6xl">
            Built on doing the job right
          </h2>
          <p className="text-lg text-muted-foreground">
            We are a small, hands-on team. No call centres and no runaround: the people you talk to are the people
            who do the work, and we take pride in it.
          </p>
        </div>
        <div className="relative isolate">
          <img src="{{photo.1}}" alt="{{alt.1}}" className="aspect-[4/3] w-full object-cover" />
          <div className="absolute -right-3 -bottom-3 -z-10 hidden size-full border-2 border-primary md:block" />
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Message us', text: 'A few details about the job are enough to start.' },
  { title: 'Get a price', text: 'A clear, fixed price before any work begins.' },
  { title: 'Consider it done', text: 'We do the work and leave everything tidy.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="py-20 md:py-28">
      <div className="container space-y-12">
        <h2 className="font-heading text-5xl leading-none font-bold tracking-tighter uppercase md:text-6xl">
          Three steps. <span className="text-primary">That is it.</span>
        </h2>
        <ol className="grid gap-px bg-border md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal space-y-6 bg-background p-8 md:p-10">
              <span className="font-heading text-7xl leading-none font-bold text-primary">{index + 1}</span>
              <h3 className="font-heading text-2xl font-bold uppercase">{step.title}</h3>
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
    <section data-section-id="contact" id="contact" className="border-t border-border bg-card py-20 md:py-28">
      <div className="container grid gap-12 md:grid-cols-2 md:gap-20">
        <div className="space-y-6">
          <h2 className="font-heading text-6xl leading-[0.9] font-bold tracking-tighter uppercase md:text-7xl">
            Let us
            <br />
            <span className="text-primary">talk.</span>
          </h2>
          <p className="max-w-md text-lg text-muted-foreground">
            Tell us about the job. We reply with a straight answer and a fixed price, no obligation.
          </p>
        </div>
        <div className="border border-border bg-background p-6 md:p-8">
          <LeadForm formKey="contact" submitLabel="Send it" />
        </div>
      </div>
    </section>
  );
}
`;

export const BOLD_DARK: DesignPack = {
  id: 'bold-dark',
  name: 'Bold dark',
  kind: 'website',
  feel: 'sharp',
  direction: 'bold high-contrast dark',
  description:
    'A near-black base with one electric lime, Space Grotesk set big, tight and uppercase, small square corners. A statement hero with a lime keyword strip and a full-width photo band, a numbered service index with hover arrows, an offset-framed photo and a three-step grid.',
  fits: [
    'bold',
    'dark',
    'edgy',
    'gym',
    'fitness',
    'crossfit',
    'boxing',
    'martial',
    'barber*',
    'tattoo*',
    'music',
    'band',
    'nightclub',
    'cocktail*',
    'garage',
    'mechanic*',
    'detailing',
    'motorbike*',
    'security',
    'vinyl',
    'skate*',
    'supplement*',
    'protein',
    'gaming',
  ],
  theme: {
    preset: 'bold-dark',
    colors: {
      primary: '#c8f560',
      primaryForeground: '#0a0a0b',
      secondary: '#f4f4f5',
      accent: '#c8f560',
      background: '#0a0a0b',
      surface: '#131316',
      foreground: '#f4f4f5',
      muted: '#a1a1aa',
      border: '#27272a',
    },
    fonts: { heading: 'space-grotesk', body: 'inter' },
    radius: 'sm',
    buttonStyle: 'solid',
    density: 'comfortable',
  },
  photoQueries: ['dramatic dark workshop', 'professional at work night'],
  files: {},
};

/** PROTOTYPE-QUALITY-PLAN PQ5.2: this look's header, footer and sections, as blocks (`code/blocks`). */
export const BOLD_DARK_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'border-t border-border py-20 md:py-28',
    headingClass:
      'font-heading text-5xl leading-none font-bold tracking-tighter uppercase md:text-6xl',
    eyebrowClass: 'text-sm font-semibold tracking-widest text-primary uppercase',
  }),
  contact: CONTACT,
};
