import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** EN9 "Soft blush": a blush-white base, deep plum ink, one dusty rose and a soft sand, Cormorant Garamond with Urbanist,
 * arched photos and pill buttons. A split hero with a tall arch and a small round photo, soft treatment cards with
 * icons, an arched story photo, a rounded "your visit" band and a centred contact card. Calm and premium, for salons,
 * spas, nail and lash studios and anyone whose work is about feeling looked after. */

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
        className="sr-only rounded-full bg-foreground px-4 py-2 text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header data-section-id="header" className="sticky top-0 z-40 bg-background/90 backdrop-blur">
        <div className="container flex h-20 items-center gap-8">
          <Link to="/" className="min-w-0 truncate font-heading text-2xl font-semibold tracking-wide text-foreground no-underline">
            {name}
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-8 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="text-[0.95rem] text-muted-foreground no-underline transition hover:text-foreground aria-[current=page]:text-primary"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-3 md:ml-0">
            <Link
              to="/#contact"
              className="hidden h-11 items-center rounded-full bg-primary px-6 text-sm font-medium text-primary-foreground no-underline transition hover:brightness-110 md:inline-flex"
            >
              Get in touch
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full bg-muted [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" strokeWidth={1.75} />
              </summary>
              <nav aria-label="Mobile" className="absolute top-14 right-0 w-64 rounded-3xl border border-border bg-background p-2 shadow-xl shadow-foreground/5">
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block rounded-2xl px-4 py-3 text-foreground no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block rounded-full bg-primary px-4 py-3 text-center font-medium text-primary-foreground no-underline"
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
      <footer data-section-id="footer" className="rounded-t-[2.5rem] bg-muted">
        <div className="container space-y-8 py-16 text-center">
          <p className="font-heading text-4xl font-semibold tracking-wide">{name}</p>
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-8 gap-y-3">
            {pages.map((page) => (
              <Link key={page.path} to={page.path} className="text-muted-foreground no-underline hover:text-foreground">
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
    <section data-section-id="hero" className="overflow-hidden">
      <div className="container grid items-center gap-14 py-14 md:grid-cols-2 md:py-24 lg:gap-20">
        <div className="space-y-8">
          <p className="inline-flex rounded-full bg-muted px-4 py-1.5 text-sm text-muted-foreground">{{type}}</p>
          <h1 className="font-heading text-5xl leading-[1.02] font-semibold text-balance md:text-7xl">
            Time for you, <span className="text-primary">beautifully spent</span>
          </h1>
          <p className="max-w-md text-lg leading-relaxed text-muted-foreground">
            A calm space, gentle hands and real attention to detail. Come as you are and leave feeling wonderful.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/#contact"
              className="inline-flex h-12 items-center rounded-full bg-primary px-7 font-medium text-primary-foreground no-underline transition hover:brightness-110"
            >
              Get in touch
            </Link>
            <Link
              to="/#services"
              className="inline-flex h-12 items-center rounded-full border border-border bg-background px-7 font-medium text-foreground no-underline transition hover:bg-muted"
            >
              See treatments
            </Link>
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-md md:max-w-none">
          <div className="absolute inset-x-6 -bottom-4 top-10 rounded-t-full bg-brand-accent/40" />
          <img
            src="{{photo.wide.0}}"
            alt="{{alt.0}}"
            className="relative aspect-[4/5] w-full rounded-t-full rounded-b-[2rem] object-cover"
          />
          <img
            src="{{photo.1}}"
            alt="{{alt.1}}"
            className="absolute -bottom-6 -left-4 hidden size-36 rounded-full border-[6px] border-background object-cover shadow-lg md:block lg:size-44"
          />
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `import { Droplets, Flower2, Heart, Sparkles } from 'lucide-react';

const treatments = [
  { icon: Heart, title: 'Your first visit', text: 'A relaxed chat about what you would like, so everything suits you.' },
  { icon: Sparkles, title: 'Signature treatments', text: 'Our favourite treatments, done slowly and with real care.' },
  { icon: Droplets, title: 'Regular care', text: 'Little and often, to keep you feeling your best between visits.' },
  { icon: Flower2, title: 'Special occasions', text: 'Something to look forward to before a big day, or just because.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="py-20 md:py-28">
      <div className="container space-y-14">
        <div className="mx-auto max-w-2xl space-y-4 text-center">
          <p className="text-sm tracking-[0.2em] text-primary uppercase">Treatments</p>
          <h2 className="font-heading text-4xl font-semibold text-balance md:text-6xl">Made to make you feel good</h2>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {treatments.map((treatment) => (
            <div key={treatment.title} className="reveal space-y-4 rounded-[2rem] bg-muted p-7 transition hover:-translate-y-1">
              <span className="flex size-12 items-center justify-center rounded-full bg-background text-primary">
                <treatment.icon className="size-5" strokeWidth={1.75} />
              </span>
              <h3 className="font-heading text-2xl font-semibold">{treatment.title}</h3>
              <p className="leading-relaxed text-muted-foreground">{treatment.text}</p>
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
    <section data-section-id="about" id="about" className="py-20 md:py-28">
      <div className="container grid items-center gap-14 md:grid-cols-12">
        <img
          src="{{photo.2}}"
          alt="{{alt.2}}"
          className="aspect-[4/5] w-full rounded-t-full rounded-b-[2rem] object-cover md:col-span-5"
        />
        <div className="space-y-8 md:col-span-6 md:col-start-7">
          <p className="text-sm tracking-[0.2em] text-primary uppercase">About us</p>
          <h2 className="font-heading text-4xl leading-tight font-semibold text-balance md:text-5xl">
            A little calm in a busy week
          </h2>
          <p className="max-w-lg text-lg leading-relaxed text-muted-foreground">
            We made the kind of place we wanted to visit ourselves: unhurried, welcoming and attentive. Every
            appointment starts with listening, so you leave with exactly what you came for.
          </p>
          <p className="max-w-lg border-l-2 border-primary pl-5 font-heading text-2xl leading-snug font-semibold">
            Your time with us should feel like a pause, not another thing on the list.
          </p>
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Get in touch', text: 'Send a message with what you would like and when suits you.' },
  { title: 'We find a time', text: 'We reply personally and agree a time that works for you.' },
  { title: 'Relax and enjoy', text: 'Arrive, unwind and enjoy time that is just for you.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="py-8 md:py-12">
      <div className="container">
        <div className="space-y-12 rounded-[2.5rem] bg-muted px-6 py-14 md:px-14 md:py-20">
          <h2 className="text-center font-heading text-4xl font-semibold text-balance md:text-5xl">Your visit</h2>
          <ol className="grid gap-10 md:grid-cols-3">
            {steps.map((step, index) => (
              <li key={step.title} className="reveal space-y-3 text-center">
                <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-background font-heading text-2xl font-semibold text-primary">
                  {index + 1}
                </span>
                <h3 className="font-heading text-2xl font-semibold">{step.title}</h3>
                <p className="mx-auto max-w-xs leading-relaxed text-muted-foreground">{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
`;

const CONTACT = `import { LeadForm } from '@orngpages/site-kit';

export default function Contact() {
  return (
    <section data-section-id="contact" id="contact" className="py-20 md:py-28">
      <div className="container max-w-3xl">
        <div className="space-y-10 rounded-[2.5rem] border border-border bg-background p-6 shadow-xl shadow-foreground/5 md:p-14">
          <div className="space-y-4 text-center">
            <p className="text-sm tracking-[0.2em] text-primary uppercase">Get in touch</p>
            <h2 className="font-heading text-4xl font-semibold text-balance md:text-5xl">We would love to see you</h2>
            <p className="mx-auto max-w-md leading-relaxed text-muted-foreground">
              Tell us what you have in mind and we will reply personally to find a time.
            </p>
          </div>
          <LeadForm formKey="contact" submitLabel="Send message" />
        </div>
      </div>
    </section>
  );
}
`;

export const SOFT_BLUSH: DesignPack = {
  id: 'soft-blush',
  name: 'Soft blush',
  kind: 'website',
  feel: 'soft',
  direction: 'soft blush',
  description:
    'A blush-white base with deep plum ink, one dusty rose and a soft sand, Cormorant Garamond semibold headings with Urbanist text, arched photos (round tops, soft bottoms) and pill buttons. A split hero with a tall arched photo over a sand arch and a small round photo, soft rounded treatment cards with icons in white circles, an arched story photo beside a rose-ruled quote, a rounded "your visit" band and a centred contact card.',
  fits: [
    'soft',
    'gentle',
    'calm',
    'serene',
    'feminine',
    'blush',
    'pamper*',
    'relax*',
    'self-care',
    'salon',
    'beauty',
    'spa',
    'nail*',
    'manicure*',
    'pedicure*',
    'lash*',
    'brow*',
    'facial*',
    'massage',
    'wax*',
    'threading',
    'makeup',
    'make-up',
    'esthetic*',
    'aesthetician',
    'skin',
    'wellness',
    'reflexology',
    'cosmetic*',
    'lingerie',
    'bath bomb*',
    'body care',
  ],
  theme: {
    preset: 'soft-blush',
    colors: {
      primary: '#97455a',
      primaryForeground: '#ffffff',
      secondary: '#4b2e3b',
      accent: '#ecc9ab',
      background: '#fbf6f3',
      surface: '#f4e8e3',
      foreground: '#2e1f26',
      muted: '#6e5a62',
      border: '#ead9d2',
    },
    fonts: { heading: 'cormorant-garamond', body: 'urbanist' },
    radius: 'lg',
    buttonStyle: 'pill',
    density: 'airy',
  },
  photoQueries: ['calm spa treatment soft light', 'beauty salon interior soft'],
  files: {},
};

/** This look's header, footer and sections, as blocks (`code/blocks`). */
export const SOFT_BLUSH_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'py-20 md:py-28',
    headingClass: 'font-heading text-4xl font-semibold md:text-5xl',
    eyebrowClass: 'text-sm tracking-[0.2em] text-primary uppercase',
  }),
  contact: CONTACT,
};
