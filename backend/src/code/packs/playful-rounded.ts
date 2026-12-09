import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** BQ4.2 "Playful rounded": a warm cream base, coral and teal, a friendly round sans, everything pill-shaped and soft.
 * A centred hero with a rotated sticker and a photo collage, colourful bento tiles and big friendly numbers. Warm and
 * approachable, for family, pets, kids, food and community businesses. */

const LAYOUT = `import type { ReactNode } from 'react';
import { Link, usePages, useSite } from '@orngpages/site-kit';
import { Menu, Smile } from 'lucide-react';

export default function Layout({ children }: { children: ReactNode }) {
  const { name, year } = useSite();
  const pages = usePages();
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main"
        className="sr-only rounded-full bg-foreground px-4 py-2 text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header data-section-id="header" className="sticky top-0 z-40 px-3 pt-3">
        <div className="container flex h-16 items-center gap-6 rounded-full border border-border bg-card/90 px-3 pl-5 shadow-sm backdrop-blur md:px-4 md:pl-6">
          <Link
            to="/"
            className="flex min-w-0 items-center gap-2 font-heading text-lg font-bold text-foreground no-underline"
          >
            <span className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Smile className="size-5" />
            </span>
            <span className="truncate">{name}</span>
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-1 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="rounded-full px-4 py-2 text-sm font-semibold text-muted-foreground no-underline transition hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-2 text-sm md:ml-0">
            <Link
              to="/#contact"
              className="hidden rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground no-underline shadow-[0_4px_0_0] shadow-primary/40 transition hover:-translate-y-0.5 md:inline-flex"
            >
              Say hello
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full bg-muted [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" />
              </summary>
              <nav
                aria-label="Mobile"
                className="absolute top-14 right-0 w-60 rounded-3xl border border-border bg-card p-2 shadow-xl"
              >
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block rounded-2xl px-4 py-3 font-semibold text-foreground no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block rounded-2xl bg-primary px-4 py-3 text-center font-bold text-primary-foreground no-underline"
                >
                  Say hello
                </Link>
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer data-section-id="footer" className="px-3 pb-3">
        <div className="container flex flex-col gap-6 rounded-[2.5rem] bg-foreground px-8 py-12 text-background md:flex-row md:items-center md:justify-between md:px-12">
          <p className="font-heading text-2xl font-bold">{name}</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 font-semibold">
            {pages.map((page) => (
              <Link key={page.path} to={page.path} className="text-background/70 no-underline hover:text-background">
                {page.label}
              </Link>
            ))}
          </nav>
          <p className="text-sm text-background/80">
            © {year} {name}
          </p>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';
import { Heart, Sparkles } from 'lucide-react';

export default function Hero() {
  return (
    <section data-section-id="hero" className="overflow-hidden">
      <div className="container space-y-12 pt-16 pb-20 text-center md:pt-24">
        <div className="mx-auto max-w-3xl space-y-7">
          <p className="inline-flex items-center gap-2 rounded-full bg-brand-accent/15 px-4 py-1.5 text-sm font-bold text-foreground">
            <Sparkles className="size-4 text-brand-accent" /> {{type}}
          </p>
          <h1 className="font-heading text-4xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-5xl md:text-7xl">
            Happy people, <span className="text-primary">great days</span> and lots of care
          </h1>
          <p className="mx-auto max-w-xl text-lg text-muted-foreground md:text-xl">
            We make it easy, friendly and fun. Tell us what you need and we will take great care of the rest.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              to="/#contact"
              className="inline-flex h-14 items-center rounded-full bg-primary px-8 text-lg font-bold text-primary-foreground no-underline shadow-[0_6px_0_0] shadow-primary/40 transition hover:-translate-y-0.5"
            >
              Say hello
            </Link>
            <Link
              to="/#services"
              className="inline-flex h-14 items-center rounded-full bg-card px-8 text-lg font-bold text-foreground no-underline ring-2 ring-border transition hover:ring-foreground"
            >
              See what we do
            </Link>
          </div>
        </div>
        <div className="relative mx-auto grid max-w-5xl grid-cols-3 items-end gap-3 md:gap-5">
          <img src="{{photo.1}}" alt="{{alt.1}}" className="aspect-[3/4] w-full rounded-[2rem] object-cover" />
          <img
            src="{{photo.wide.0}}"
            alt="{{alt.0}}"
            className="aspect-[3/4] w-full -translate-y-6 rounded-[2rem] object-cover shadow-xl md:-translate-y-10"
          />
          <img src="{{photo.2}}" alt="{{alt.2}}" className="aspect-[3/4] w-full rounded-[2rem] object-cover" />
          <span className="absolute -top-4 right-2 flex size-20 rotate-12 items-center justify-center rounded-full bg-brand-accent text-center text-xs leading-tight font-extrabold text-foreground shadow-lg md:-top-8 md:right-8 md:size-28 md:text-sm">
            <span>
              <Heart className="mx-auto mb-1 size-5 fill-current" />
              Loved locally
            </span>
          </span>
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `import { CalendarHeart, Gift, PartyPopper, Smile } from 'lucide-react';

const services = [
  {
    icon: Smile,
    title: 'Everyday care',
    text: 'The regular stuff, done with a smile and real attention.',
    tile: 'bg-primary text-primary-foreground',
  },
  {
    icon: CalendarHeart,
    title: 'Book a slot',
    text: 'Pick a time that suits you, we will be there.',
    tile: 'bg-brand-accent text-foreground',
  },
  {
    icon: PartyPopper,
    title: 'Special occasions',
    text: 'Something big coming up? We will make it extra special.',
    tile: 'bg-card text-foreground ring-1 ring-border',
  },
  {
    icon: Gift,
    title: 'Little extras',
    text: 'Thoughtful add-ons that make the day even better.',
    tile: 'bg-brand-secondary text-background',
  },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="py-20 md:py-28">
      <div className="container space-y-12">
        <div className="mx-auto max-w-2xl space-y-4 text-center">
          <h2 className="font-heading text-4xl font-extrabold tracking-tight text-balance md:text-5xl">
            Here is how we help
          </h2>
          <p className="text-lg text-muted-foreground">Everything you need, wrapped up with care.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {services.map((service, index) => (
            <div
              key={service.title}
              className={'reveal flex min-h-72 flex-col justify-between rounded-[2rem] p-7 transition hover:-rotate-1 ' + service.tile + (index % 2 === 1 ? ' lg:translate-y-8' : '')}
            >
              <span className="flex size-14 items-center justify-center rounded-2xl bg-background/25">
                <service.icon className="size-7" />
              </span>
              <div className="space-y-2">
                <h3 className="font-heading text-2xl font-bold">{service.title}</h3>
                <p>{service.text}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const ABOUT = `import { Check } from 'lucide-react';

const promises = ['Friendly faces you get to know', 'Always on time, always tidy', 'Care in every little detail'];

export default function About() {
  return (
    <section data-section-id="about" id="about" className="py-20 md:py-28">
      <div className="container">
        <div className="grid items-center gap-10 rounded-[2.5rem] bg-muted p-6 md:grid-cols-2 md:p-12 lg:gap-16">
          <img src="{{photo.3}}" alt="{{alt.3}}" className="aspect-square w-full rounded-[2rem] object-cover" />
          <div className="space-y-6">
            <h2 className="font-heading text-4xl font-extrabold tracking-tight text-balance md:text-5xl">
              Hi! We are so glad you are here
            </h2>
            <p className="text-lg text-muted-foreground">
              We are a small, friendly team who genuinely love what we do. Every day we try to make someone’s day a
              little bit better.
            </p>
            <ul className="space-y-3">
              {promises.map((promise) => (
                <li key={promise} className="flex items-center gap-3 font-semibold">
                  <span className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-4" strokeWidth={3} />
                  </span>
                  {promise}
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
  { title: 'Say hello', text: 'Send us a message, it only takes a minute.' },
  { title: 'We chat', text: 'We get to know what you need and find the perfect fit.' },
  { title: 'All sorted!', text: 'We take care of everything. You enjoy the result.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="py-20 md:py-28">
      <div className="container space-y-12">
        <h2 className="text-center font-heading text-4xl font-extrabold tracking-tight md:text-5xl">
          Easy as 1, 2, 3
        </h2>
        <ol className="grid gap-6 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal space-y-3 rounded-[2rem] bg-card p-8 text-center ring-1 ring-border">
              <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-primary/15 font-heading text-3xl font-extrabold text-primary">
                {index + 1}
              </span>
              <h3 className="font-heading text-2xl font-bold">{step.title}</h3>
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
    <section data-section-id="contact" id="contact" className="py-20 md:py-28">
      <div className="container">
        <div className="grid gap-10 rounded-[2.5rem] bg-primary p-6 text-primary-foreground md:grid-cols-2 md:p-12">
          <div className="space-y-5 md:pt-6">
            <h2 className="font-heading text-4xl font-extrabold tracking-tight text-balance md:text-6xl">
              Let us make your day!
            </h2>
            <p className="max-w-md text-lg">
              Drop us a line and we will get back to you soon. No question is too small.
            </p>
          </div>
          <div className="rounded-[2rem] bg-card p-6 text-foreground md:p-8">
            <LeadForm formKey="contact" submitLabel="Send with love" />
          </div>
        </div>
      </div>
    </section>
  );
}
`;

export const PLAYFUL_ROUNDED: DesignPack = {
  id: 'playful-rounded',
  name: 'Playful rounded',
  kind: 'website',
  feel: 'soft',
  direction: 'playful rounded',
  description:
    'A warm cream base with coral, sunny yellow and deep teal, Poppins heavy headings and Nunito text, everything fully rounded with pill buttons that have a soft drop shadow. A floating pill header, a centred hero with a three-photo collage and a rotated sticker, colourful staggered bento tiles, a rounded "about" card and a coral contact panel.',
  fits: [
    'fun',
    'friendly',
    'playful',
    'colourful',
    'colorful',
    'kid',
    'child',
    'children',
    'daycare',
    'nursery',
    'tutor*',
    'pet',
    'dog',
    'puppy',
    'groom*',
    'toy',
    'party',
    'parties',
    'ice cream',
    'sweet',
    'candy',
    'camp',
    'baby',
    'babies',
    'sticker*',
    'plush*',
    'balloon*',
    'board game*',
  ],
  theme: {
    preset: 'playful-rounded',
    colors: {
      primary: '#bc3a20',
      primaryForeground: '#ffffff',
      secondary: '#0f5e5a',
      accent: '#ffc53d',
      background: '#fff8ef',
      surface: '#fdeedd',
      foreground: '#2a1d14',
      muted: '#6e5a4c',
      border: '#f0dcc6',
    },
    fonts: { heading: 'poppins', body: 'nunito' },
    radius: 'full',
    buttonStyle: 'pill',
    density: 'comfortable',
  },
  photoQueries: ['happy people smiling', 'colorful friendly'],
  files: {},
};

/** PROTOTYPE-QUALITY-PLAN PQ5.2: this look's header, footer and sections, as blocks (`code/blocks`). */
export const PLAYFUL_ROUNDED_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'bg-muted py-20 md:py-28',
    headingClass: 'font-heading text-4xl font-extrabold tracking-tight md:text-5xl',
    eyebrowClass: 'text-sm font-bold text-primary',
  }),
  contact: CONTACT,
};
