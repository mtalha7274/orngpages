import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** EN9 "Evening bistro": a deep espresso base, warm cream type and one brass accent, DM Serif Display with Karla,
 * fine rules and almost square corners. A full-bleed photo hero that fades into the page, a three-column "to eat, to
 * drink, to celebrate" row, a framed photo beside a pull quote and a framed booking form. Moody and welcoming, for
 * restaurants, bistros, wine bars and evening places. */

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
        className="sr-only bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header data-section-id="header" className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="container flex h-20 items-center gap-10">
          <Link to="/" className="min-w-0 truncate font-heading text-2xl text-foreground no-underline">
            {name}
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-8 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="text-sm tracking-[0.15em] text-muted-foreground uppercase no-underline transition hover:text-foreground aria-[current=page]:text-primary"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-3 md:ml-0">
            <Link
              to="/#contact"
              className="hidden h-11 items-center rounded-button border border-primary px-5 text-sm tracking-[0.15em] text-primary uppercase no-underline transition hover:bg-primary hover:text-primary-foreground md:inline-flex"
            >
              Visit us
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-button border border-border [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" strokeWidth={1.5} />
              </summary>
              <nav aria-label="Mobile" className="absolute top-14 right-0 w-64 border border-border bg-card p-2 shadow-2xl">
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block px-3 py-3 text-sm tracking-[0.15em] text-foreground uppercase no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block bg-primary px-3 py-3 text-center text-sm tracking-[0.15em] text-primary-foreground uppercase no-underline"
                >
                  Visit us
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
        <div className="container space-y-8 py-16 text-center">
          <div className="flex items-center justify-center gap-4" aria-hidden="true">
            <span className="h-px w-16 bg-border" />
            <span className="size-1.5 rotate-45 bg-primary" />
            <span className="h-px w-16 bg-border" />
          </div>
          <p className="font-heading text-3xl md:text-4xl">{name}</p>
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-8 gap-y-3">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                className="text-sm tracking-[0.15em] text-muted-foreground uppercase no-underline hover:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <p className="text-sm text-muted-foreground">
            © {year} {name}
          </p>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';

export default function Hero() {
  return (
    <section data-section-id="hero" className="relative isolate overflow-hidden">
      <img
        src="{{photo.wide.0}}"
        alt="{{alt.0}}"
        className="absolute inset-0 -z-10 h-full w-full object-cover opacity-60"
      />
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-background/80 to-background/30" />
      <div className="container flex min-h-[78vh] flex-col justify-end gap-8 pt-40 pb-16 md:pb-24">
        <p className="text-sm tracking-[0.3em] text-primary uppercase">{{type}}</p>
        <h1 className="max-w-4xl font-heading text-5xl leading-[1.02] font-normal text-balance md:text-7xl lg:text-8xl">
          An evening worth staying for
        </h1>
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <p className="max-w-lg text-lg leading-relaxed text-foreground/85">
            Good food, a warm room and people who are glad you came. Pull up a chair and take your time.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/#contact"
              className="inline-flex h-12 items-center rounded-button bg-primary px-7 text-sm tracking-[0.15em] text-primary-foreground uppercase no-underline transition hover:brightness-110"
            >
              Plan a visit
            </Link>
            <Link
              to="/#about"
              className="inline-flex h-12 items-center rounded-button border border-foreground/40 px-7 text-sm tracking-[0.15em] text-foreground uppercase no-underline transition hover:border-foreground"
            >
              Our story
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `const offers = [
  { label: 'To eat', title: 'From the kitchen', text: 'Dishes cooked to order, with ingredients we are proud to serve.' },
  { label: 'To drink', title: 'Something to pour', text: 'A glass to start the evening, or one more to finish it.' },
  { label: 'To celebrate', title: 'Gatherings', text: 'Birthdays, dinners with friends and evenings worth marking.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="border-y border-border bg-card py-20 md:py-28">
      <div className="container space-y-14">
        <div className="mx-auto max-w-2xl space-y-4 text-center">
          <p className="text-sm tracking-[0.3em] text-primary uppercase">What we offer</p>
          <h2 className="font-heading text-4xl font-normal text-balance md:text-6xl">Come hungry, leave happy</h2>
        </div>
        <div className="grid gap-12 md:grid-cols-3 md:gap-0 md:divide-x md:divide-border">
          {offers.map((offer) => (
            <div key={offer.title} className="reveal space-y-4 text-center md:px-10">
              <p className="text-xs tracking-[0.3em] text-muted-foreground uppercase">{offer.label}</p>
              <h3 className="font-heading text-3xl font-normal">{offer.title}</h3>
              <p className="mx-auto max-w-xs leading-relaxed text-muted-foreground">{offer.text}</p>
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
        <div className="relative md:col-span-5">
          <div className="absolute -inset-3 border border-primary/50 md:-inset-4" />
          <img src="{{photo.1}}" alt="{{alt.1}}" className="relative aspect-[3/4] w-full object-cover" />
        </div>
        <div className="space-y-8 md:col-span-6 md:col-start-7">
          <p className="text-sm tracking-[0.3em] text-primary uppercase">Our story</p>
          <blockquote className="font-heading text-3xl leading-snug font-normal text-balance md:text-5xl">
            We wanted a place where the food is honest, the welcome is real and nobody is in a hurry.
          </blockquote>
          <p className="max-w-lg leading-relaxed text-muted-foreground">
            Every plate goes out the way we would want it ourselves. Come for dinner, stay for the conversation, and
            let us take care of the rest.
          </p>
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Get in touch', text: 'Tell us the day, the time and how many of you are coming.' },
  { title: 'We confirm', text: 'We reply to confirm your visit and anything you have asked for.' },
  { title: 'Enjoy the evening', text: 'Arrive, settle in and leave the rest to us.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="border-t border-border py-20 md:py-28">
      <div className="container grid gap-12 md:grid-cols-[1fr_2fr]">
        <h2 className="font-heading text-4xl font-normal text-balance md:text-5xl">Planning a visit</h2>
        <ol className="space-y-0">
          {steps.map((step, index) => (
            <li
              key={step.title}
              className="reveal grid gap-2 border-t border-border py-7 last:border-b sm:grid-cols-[6rem_1fr_1.4fr] sm:gap-6"
            >
              <span className="font-heading text-2xl text-primary">No. {index + 1}</span>
              <h3 className="font-heading text-2xl font-normal">{step.title}</h3>
              <p className="leading-relaxed text-muted-foreground">{step.text}</p>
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
    <section data-section-id="contact" id="contact" className="bg-card py-20 md:py-28">
      <div className="container grid gap-14 md:grid-cols-12">
        <div className="space-y-6 md:col-span-5">
          <p className="text-sm tracking-[0.3em] text-primary uppercase">Visit us</p>
          <h2 className="font-heading text-4xl font-normal text-balance md:text-6xl">Save us a seat at your table</h2>
          <p className="leading-relaxed text-muted-foreground">
            Planning a visit, a celebration or just have a question? Send us a note and we will reply personally.
          </p>
        </div>
        <div className="border border-border p-2 md:col-span-6 md:col-start-7">
          <div className="border border-primary/40 bg-background p-6 md:p-10">
            <LeadForm formKey="contact" submitLabel="Send message" />
          </div>
        </div>
      </div>
    </section>
  );
}
`;

export const EVENING_BISTRO: DesignPack = {
  id: 'evening-bistro',
  name: 'Evening bistro',
  kind: 'website',
  feel: 'sharp',
  direction: 'evening bistro',
  description:
    'A deep espresso base with warm cream type and one brass accent, DM Serif Display headings (regular weight, set large) with Karla text, letter-spaced uppercase labels, fine rules and square corners. A full-bleed photo hero that fades into the page with the headline at its foot, a three-column "to eat, to drink, to celebrate" row split by hairlines, a photo in an offset brass frame beside a pull quote, numbered "No. 1" steps and a double-framed contact form.',
  fits: [
    'moody',
    'intimate',
    'evening',
    'candlelit',
    'restaurant',
    'bistro',
    'brasserie',
    'trattoria',
    'osteria',
    'tapas',
    'steak*',
    'grill',
    'dining',
    'fine dining',
    'dinner',
    'supper',
    'chef',
    'tasting',
    'wine bar',
    'cocktail bar',
    'bar',
    'pub',
    'gastropub',
    'speakeasy',
    'izakaya',
    'sushi',
    'ramen',
    'oyster*',
    'seafood',
  ],
  theme: {
    preset: 'evening-bistro',
    colors: {
      primary: '#e0a458',
      primaryForeground: '#17130f',
      secondary: '#f3ebdd',
      accent: '#8c3b2e',
      background: '#17130f',
      surface: '#221c17',
      foreground: '#f3ebdd',
      muted: '#b7a994',
      border: '#3a3129',
    },
    fonts: { heading: 'dm-serif-display', body: 'karla' },
    radius: 'sm',
    buttonStyle: 'solid',
    density: 'airy',
  },
  photoQueries: ['restaurant table evening warm light', 'chef plating dish'],
  files: {},
};

/** This look's header, footer and sections, as blocks (`code/blocks`). */
export const EVENING_BISTRO_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'border-t border-border py-20 md:py-28',
    headingClass: 'font-heading text-4xl font-normal md:text-5xl',
    eyebrowClass: 'text-sm tracking-[0.3em] text-primary uppercase',
  }),
  contact: CONTACT,
};
