import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** BQ4.2 "Swiss minimal": white, black and one pure red, a tight grotesk, no corners at all. A strict 12-column grid with
 * hairline rules, an index column of numbers, a grayscale photo and lots of air. Calm, precise and premium. */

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
        className="sr-only bg-foreground px-4 py-2 text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header data-section-id="header" className="sticky top-0 z-40 bg-background">
        <div className="container grid h-16 grid-cols-12 items-center border-b border-foreground">
          <Link
            to="/"
            className="col-span-7 min-w-0 truncate font-heading text-base font-semibold tracking-tight text-foreground no-underline md:col-span-4"
          >
            {name}
          </Link>
          <nav aria-label="Main" className="col-span-5 hidden gap-8 md:flex">
            {pages.map((page, index) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="text-sm text-muted-foreground no-underline hover:text-foreground aria-[current=page]:text-foreground"
              >
                <span className="mr-1.5 text-xs tabular-nums">0{index + 1}</span>
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="col-span-5 flex items-center justify-end gap-4 text-sm md:col-span-3">
            <Link
              to="/#contact"
              className="hidden text-sm font-medium whitespace-nowrap text-primary no-underline hover:underline md:block"
            >
              Contact →
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" />
              </summary>
              <nav
                aria-label="Mobile"
                className="absolute top-14 right-0 w-56 border border-foreground bg-background"
              >
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block border-b border-border px-4 py-3 text-sm text-foreground no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="block bg-primary px-4 py-3 text-sm font-medium text-primary-foreground no-underline"
                >
                  Contact →
                </Link>
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer data-section-id="footer">
        <div className="container grid grid-cols-12 gap-y-6 border-t border-foreground py-10 text-sm">
          <p className="col-span-12 font-medium md:col-span-4">{name}</p>
          <nav aria-label="Footer" className="col-span-12 flex flex-wrap gap-6 md:col-span-6">
            {pages.map((page) => (
              <Link key={page.path} to={page.path} className="text-muted-foreground no-underline hover:text-foreground">
                {page.label}
              </Link>
            ))}
          </nav>
          <p className="col-span-12 text-muted-foreground md:col-span-2 md:text-right">© {year}</p>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';

export default function Hero() {
  return (
    <section data-section-id="hero">
      <div className="container grid grid-cols-12 gap-y-10 pt-16 pb-20 md:pt-28 md:pb-28">
        <p className="col-span-12 text-sm text-muted-foreground md:col-span-3">
          <span className="mr-2 inline-block size-2 bg-primary" />
          {{type}}
        </p>
        <div className="col-span-12 space-y-10 md:col-span-9">
          <h1 className="font-heading text-4xl leading-[1.02] font-semibold tracking-tighter text-balance sm:text-5xl md:text-7xl lg:text-8xl">
            Good work, clearly priced, done on time.
          </h1>
          <div className="grid gap-8 md:grid-cols-2">
            <p className="text-lg text-muted-foreground">
              We keep it simple: you tell us what you need, we tell you exactly what it costs, and then we do it
              properly.
            </p>
            <div className="flex items-start gap-6 md:justify-end">
              <Link
                to="/#contact"
                className="inline-flex h-12 items-center bg-primary px-6 text-sm font-medium text-primary-foreground no-underline transition hover:bg-foreground"
              >
                Request a quote
              </Link>
              <Link
                to="/#services"
                className="inline-flex h-12 items-center text-sm font-medium text-foreground underline underline-offset-4"
              >
                Our services
              </Link>
            </div>
          </div>
        </div>
      </div>
      <div className="container">
        <img
          src="{{photo.wide.0}}"
          alt="{{alt.0}}"
          className="aspect-[21/9] w-full object-cover grayscale"
        />
      </div>
    </section>
  );
}
`;

const SERVICES = `const services = [
  { title: 'Assessment', text: 'We look at what you need and give you a fixed price in writing.' },
  { title: 'Complete service', text: 'Everything handled from start to finish, to one standard.' },
  { title: 'Maintenance', text: 'A regular schedule that keeps things in order all year.' },
  { title: 'Repairs', text: 'We find the cause, fix it properly and explain what we did.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="py-24 md:py-32">
      <div className="container grid grid-cols-12 gap-y-10">
        <h2 className="col-span-12 font-heading text-sm font-medium text-muted-foreground md:col-span-3">
          Services
        </h2>
        <ol className="col-span-12 border-t border-foreground md:col-span-9">
          {services.map((service, index) => (
            <li key={service.title} className="reveal grid grid-cols-12 gap-4 border-b border-border py-8">
              <span className="col-span-2 text-sm text-primary tabular-nums md:col-span-1">0{index + 1}</span>
              <h3 className="col-span-10 font-heading text-2xl font-semibold tracking-tight md:col-span-5 md:text-3xl">
                {service.title}
              </h3>
              <p className="col-span-10 col-start-3 text-muted-foreground md:col-span-6 md:col-start-auto">
                {service.text}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
`;

const ABOUT = `const facts = [
  { label: 'Approach', value: 'Fixed prices, agreed before we start' },
  { label: 'Team', value: 'Small and hands-on' },
  { label: 'Standard', value: 'Checked twice, left tidy' },
];

export default function About() {
  return (
    <section data-section-id="about" id="about" className="bg-muted py-24 md:py-32">
      <div className="container grid grid-cols-12 gap-y-12">
        <h2 className="col-span-12 font-heading text-sm font-medium text-muted-foreground md:col-span-3">About</h2>
        <div className="col-span-12 space-y-12 md:col-span-9">
          <p className="font-heading text-3xl leading-tight font-medium tracking-tight text-balance md:text-5xl">
            We are a small team that believes the details are the job. Clear communication, careful work, nothing
            left half done.
          </p>
          <dl className="grid gap-8 border-t border-foreground pt-8 sm:grid-cols-3">
            {facts.map((fact) => (
              <div key={fact.label} className="reveal space-y-2">
                <dt className="text-sm text-muted-foreground">{fact.label}</dt>
                <dd className="text-lg font-medium">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Brief', text: 'You tell us what you need, in a message or a call.' },
  { title: 'Quote', text: 'A fixed price and a date, in writing.' },
  { title: 'Delivery', text: 'We do the work and walk you through it.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="py-24 md:py-32">
      <div className="container grid grid-cols-12 gap-y-10">
        <h2 className="col-span-12 font-heading text-sm font-medium text-muted-foreground md:col-span-3">Process</h2>
        <div className="col-span-12 grid gap-px bg-foreground md:col-span-9 md:grid-cols-3">
          {steps.map((step, index) => (
            <div key={step.title} className="reveal space-y-10 bg-background p-6 pt-5 md:min-h-64">
              <span className="block text-sm text-primary tabular-nums">0{index + 1}</span>
              <div className="space-y-2">
                <h3 className="font-heading text-2xl font-semibold tracking-tight">{step.title}</h3>
                <p className="text-muted-foreground">{step.text}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const CONTACT = `import { LeadForm } from '@orngpages/site-kit';

export default function Contact() {
  return (
    <section data-section-id="contact" id="contact" className="py-24 md:py-32">
      <div className="container grid grid-cols-12 gap-y-10 border-t border-foreground pt-10">
        <h2 className="col-span-12 font-heading text-sm font-medium text-muted-foreground md:col-span-3">Contact</h2>
        <div className="col-span-12 grid gap-12 md:col-span-9 md:grid-cols-2">
          <p className="font-heading text-4xl leading-tight font-semibold tracking-tight text-balance md:text-5xl">
            Tell us what you need. <span className="text-primary">We reply with a price.</span>
          </p>
          <LeadForm formKey="contact" submitLabel="Send request" />
        </div>
      </div>
    </section>
  );
}
`;

export const SWISS_MINIMAL: DesignPack = {
  id: 'swiss-minimal',
  name: 'Swiss minimal',
  kind: 'website',
  feel: 'sharp',
  direction: 'crisp Swiss minimal',
  description:
    'White, black and one pure red, DM Sans set tight, no corners anywhere. A strict 12-column grid with a label column on the left and hairline rules, numbered rows, a grayscale panorama photo, and a large statement paragraph instead of marketing blocks.',
  fits: [
    'minimal',
    'minimalist',
    'simple',
    'professional',
    'architect*',
    'studio',
    'design',
    'designer',
    'consult*',
    'accountan*',
    'bookkeep*',
    'lawyer',
    'solicitor',
    'legal',
    'agency',
    'photograph*',
    'engineer*',
    'clinic',
    'dental',
    'dentist',
    'therap*',
    'real estate',
    'property',
    'poster*',
    'art print*',
    'lamp*',
  ],
  theme: {
    preset: 'swiss-minimal',
    colors: {
      primary: '#d6001c',
      primaryForeground: '#ffffff',
      secondary: '#111111',
      accent: '#d6001c',
      background: '#ffffff',
      surface: '#f2f2f0',
      foreground: '#111111',
      muted: '#5f5f5c',
      border: '#dcdcd8',
    },
    fonts: { heading: 'dm-sans', body: 'dm-sans' },
    radius: 'none',
    buttonStyle: 'solid',
    density: 'airy',
  },
  photoQueries: ['minimal architecture', 'clean modern interior'],
  files: {},
};

/** PROTOTYPE-QUALITY-PLAN PQ5.2: this look's header, footer and sections, as blocks (`code/blocks`). */
export const SWISS_MINIMAL_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'bg-muted py-24 md:py-32',
    headingClass: 'font-heading text-4xl font-semibold tracking-tight md:text-5xl',
    eyebrowClass: 'text-sm text-primary',
  }),
  contact: CONTACT,
};
