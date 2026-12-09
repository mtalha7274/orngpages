import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** EN9 "Sturdy trade": a concrete off-white base, charcoal ink and one workwear orange, a heavy Archivo set tight with
 * IBM Plex Sans, small square corners and thick rules. A split hero with an offset block behind the photo, a ruled
 * grid of numbered services, a charcoal "why us" band with a checklist and a job-sheet contact panel. Solid and
 * dependable, for electricians, plumbers, roofers, builders and every hands-on trade. */

const LAYOUT = `import type { ReactNode } from 'react';
import { Link, usePages, useSite } from '@orngpages/site-kit';
import { ArrowRight, Menu } from 'lucide-react';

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
      <header data-section-id="header" className="sticky top-0 z-40 border-t-4 border-b border-t-primary border-b-border bg-background/95 backdrop-blur">
        <div className="container flex h-18 items-center gap-8">
          <Link to="/" className="min-w-0 truncate font-heading text-xl font-extrabold tracking-tight text-foreground uppercase no-underline">
            {name}
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-7 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="border-b-2 border-transparent py-1 text-sm font-semibold text-muted-foreground no-underline hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-3 md:ml-0">
            <Link
              to="/#contact"
              className="hidden h-11 items-center gap-2 rounded-button bg-primary px-5 text-sm font-bold text-primary-foreground no-underline transition hover:bg-foreground hover:text-background md:inline-flex"
            >
              Get a quote <ArrowRight className="size-4" />
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-sm border-2 border-foreground [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" strokeWidth={2.5} />
              </summary>
              <nav aria-label="Mobile" className="absolute top-14 right-0 w-64 border-2 border-foreground bg-background p-2 shadow-[6px_6px_0_0] shadow-foreground/15">
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block border-b border-border px-3 py-3 font-semibold text-foreground no-underline last:border-b-0 hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-2 block bg-primary px-3 py-3 text-center font-bold text-primary-foreground no-underline"
                >
                  Get a quote
                </Link>
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer data-section-id="footer" className="border-t-4 border-primary bg-foreground text-background">
        <div className="container grid gap-10 py-14 md:grid-cols-[1.5fr_1fr] md:items-end">
          <p className="font-heading text-3xl font-extrabold tracking-tight uppercase md:text-4xl">{name}</p>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm font-semibold">
            {pages.map((page) => (
              <Link key={page.path} to={page.path} className="text-background/80 no-underline hover:text-background">
                {page.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="border-t border-background/15">
          <p className="container py-5 text-sm text-background/80">
            © {year} {name}
          </p>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';
import { ArrowRight, Check } from 'lucide-react';

const points = ['Clear written quotes', 'We protect your home', 'Work explained plainly'];

export default function Hero() {
  return (
    <section data-section-id="hero" className="overflow-hidden border-b border-border">
      <div className="container grid items-center gap-14 py-14 md:grid-cols-[1.15fr_1fr] md:py-24">
        <div className="space-y-7">
          <p className="flex items-center gap-3 text-sm font-bold tracking-wide text-foreground uppercase">
            <span className="h-1 w-8 bg-primary" />
            {{type}}
          </p>
          <h1 className="font-heading text-4xl leading-[1.02] font-extrabold tracking-tight text-balance sm:text-5xl md:text-6xl lg:text-7xl">
            Done right. <span className="text-primary">Built to last.</span>
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
            Skilled, careful work for homes and businesses. Tell us about the job and we will tell you straight what it
            needs and what it costs.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/#contact"
              className="inline-flex h-13 items-center gap-2 rounded-button bg-primary px-7 font-bold text-primary-foreground no-underline transition hover:bg-foreground hover:text-background"
            >
              Get a quote <ArrowRight className="size-4" />
            </Link>
            <Link
              to="/#services"
              className="inline-flex h-13 items-center rounded-button border-2 border-foreground px-7 font-bold text-foreground no-underline transition hover:bg-foreground hover:text-background"
            >
              Our services
            </Link>
          </div>
          <ul className="grid gap-3 border-t border-border pt-6 text-sm font-semibold sm:grid-cols-3">
            {points.map((point) => (
              <li key={point} className="flex items-center gap-2">
                <Check className="size-4 shrink-0 text-primary" strokeWidth={3} />
                {point}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative pr-4 pb-4 md:pr-6 md:pb-6">
          <div className="absolute top-4 right-0 bottom-0 left-4 bg-primary md:top-6 md:left-6" />
          <img
            src="{{photo.wide.0}}"
            alt="{{alt.0}}"
            className="relative aspect-[4/5] w-full rounded-sm object-cover md:aspect-[5/6]"
          />
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `import { ClipboardCheck, Hammer, ShieldCheck, Wrench } from 'lucide-react';

const services = [
  { icon: Wrench, title: 'Repairs', text: 'We find the real cause of the problem and fix it properly, not just for now.' },
  { icon: Hammer, title: 'New installations', text: 'Planned with you, fitted carefully and tested before we hand it over.' },
  { icon: ShieldCheck, title: 'Upgrades', text: 'Older systems brought up to date, safer and more efficient to run.' },
  { icon: ClipboardCheck, title: 'Checks and maintenance', text: 'Regular checks that catch small issues before they become big ones.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="py-20 md:py-28">
      <div className="container space-y-12">
        <div className="grid gap-6 md:grid-cols-[1fr_1fr] md:items-end">
          <div className="space-y-4">
            <p className="flex items-center gap-3 text-sm font-bold tracking-wide uppercase">
              <span className="h-1 w-8 bg-primary" />
              Services
            </p>
            <h2 className="font-heading text-4xl font-extrabold tracking-tight text-balance md:text-5xl">
              The work we do, done properly
            </h2>
          </div>
          <p className="max-w-md text-lg text-muted-foreground md:justify-self-end">
            Big job or small, you get the same care, the same standards and a clear price before we start.
          </p>
        </div>
        <div className="grid border-t-2 border-l-2 border-foreground sm:grid-cols-2 lg:grid-cols-4">
          {services.map((service, index) => (
            <div
              key={service.title}
              className="reveal group space-y-5 border-r-2 border-b-2 border-foreground bg-background p-7 transition hover:bg-muted"
            >
              <div className="flex items-center justify-between">
                <service.icon className="size-7 text-primary" strokeWidth={2} />
                <span className="font-heading text-sm font-bold text-muted-foreground">0{index + 1}</span>
              </div>
              <h3 className="font-heading text-xl font-bold tracking-tight">{service.title}</h3>
              <p className="leading-relaxed text-muted-foreground">{service.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const ABOUT = `import { Check } from 'lucide-react';

const promises = [
  'We turn up when we say we will',
  'We explain the work before we start',
  'We protect your home and clean up after',
  'We do not leave until the job is right',
];

export default function About() {
  return (
    <section data-section-id="about" id="about" className="bg-foreground py-20 text-background md:py-28">
      <div className="container grid items-center gap-12 md:grid-cols-2 lg:gap-20">
        <img
          src="{{photo.1}}"
          alt="{{alt.1}}"
          className="aspect-[4/3] w-full rounded-sm object-cover"
        />
        <div className="space-y-8">
          <div className="space-y-4">
            <p className="flex items-center gap-3 text-sm font-bold tracking-wide uppercase">
              <span className="h-1 w-8 bg-primary" />
              Why choose us
            </p>
            <h2 className="font-heading text-4xl font-extrabold tracking-tight text-balance md:text-5xl">
              Straight talk and solid work
            </h2>
            <p className="text-lg leading-relaxed text-background/80">
              We built this business on doing the job the way we would want it done in our own homes. No shortcuts, no
              surprises and no mess left behind.
            </p>
          </div>
          <ul className="space-y-3">
            {promises.map((promise) => (
              <li key={promise} className="reveal flex items-start gap-3 border-t border-background/20 pt-3 font-semibold">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground">
                  <Check className="size-4" strokeWidth={3} />
                </span>
                {promise}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Tell us about the job', text: 'Send a message with what you need and where. A few lines is plenty.' },
  { title: 'Get a clear quote', text: 'We look at the work and give you a written price before anything starts.' },
  { title: 'We get it done', text: 'The work is done to a high standard, checked and the site left clean.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="border-b border-border bg-muted py-20 md:py-28">
      <div className="container space-y-12">
        <h2 className="max-w-2xl font-heading text-4xl font-extrabold tracking-tight text-balance md:text-5xl">
          Three simple steps
        </h2>
        <ol className="grid gap-6 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal relative space-y-4 border-2 border-foreground bg-background p-7">
              <span className="flex size-12 items-center justify-center rounded-sm bg-foreground font-heading text-xl font-extrabold text-background">
                {index + 1}
              </span>
              <h3 className="font-heading text-xl font-bold tracking-tight">{step.title}</h3>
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
import { Check } from 'lucide-react';

const include = ['What the job is', 'Where it is', 'When you would like it done'];

export default function Contact() {
  return (
    <section data-section-id="contact" id="contact" className="py-20 md:py-28">
      <div className="container grid border-2 border-foreground md:grid-cols-[1fr_1.3fr]">
        <div className="space-y-6 bg-foreground p-8 text-background md:p-12">
          <p className="flex items-center gap-3 text-sm font-bold tracking-wide uppercase">
            <span className="h-1 w-8 bg-primary" />
            Get a quote
          </p>
          <h2 className="font-heading text-4xl font-extrabold tracking-tight text-balance md:text-5xl">
            Tell us about the job
          </h2>
          <p className="leading-relaxed text-background/80">Include a few details and we will come back to you with next steps.</p>
          <ul className="space-y-3 font-semibold">
            {include.map((item) => (
              <li key={item} className="flex items-center gap-3">
                <Check className="size-4 shrink-0 text-primary" strokeWidth={3} />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-background p-8 md:p-12">
          <LeadForm formKey="contact" submitLabel="Request a quote" />
        </div>
      </div>
    </section>
  );
}
`;

export const STURDY_TRADE: DesignPack = {
  id: 'sturdy-trade',
  name: 'Sturdy trade',
  kind: 'website',
  feel: 'sharp',
  direction: 'sturdy trade',
  description:
    'A concrete off-white base with charcoal ink and one workwear orange, Archivo extra-bold headings with IBM Plex Sans text, small square corners and thick 2px rules. A split hero with a solid orange block offset behind the photo and a ruled checklist, a ruled grid of numbered services with icons, a charcoal "why choose us" band with a checklist, boxed numbered steps and a job-sheet contact panel.',
  fits: [
    'sturdy',
    'rugged',
    'solid',
    'industrial',
    'trade',
    'tradesman',
    'tradesmen',
    'electric*',
    'rewir*',
    'fuse*',
    'plumb*',
    'boiler*',
    'heating',
    'gas',
    'roof*',
    'gutter*',
    'builder',
    'building',
    'construction',
    'renovat*',
    'extension*',
    'loft*',
    'carpent*',
    'joiner*',
    'plaster*',
    'brick*',
    'mason*',
    'stonemason*',
    'scaffold*',
    'fenc*',
    'paving',
    'driveway*',
    'decking',
    'concrete',
    'groundwork*',
    'excavat*',
    'demolition',
    'tiler',
    'tiling',
    'glazier',
    'insulation',
    'weld*',
    'fabricat*',
    'locksmith*',
  ],
  theme: {
    preset: 'sturdy-trade',
    colors: {
      primary: '#b93a0b',
      primaryForeground: '#ffffff',
      secondary: '#15191e',
      accent: '#f5b301',
      background: '#f4f3ef',
      surface: '#e9e7e1',
      foreground: '#15191e',
      muted: '#4f565e',
      border: '#d3d0c8',
    },
    fonts: { heading: 'archivo', body: 'ibm-plex-sans' },
    radius: 'sm',
    buttonStyle: 'solid',
    density: 'comfortable',
  },
  photoQueries: ['tradesperson at work tools', 'construction site worker'],
  files: {},
};

/** This look's header, footer and sections, as blocks (`code/blocks`). */
export const STURDY_TRADE_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'py-20 md:py-28',
    headingClass: 'font-heading text-4xl font-extrabold tracking-tight md:text-5xl',
    eyebrowClass: 'text-sm font-bold tracking-wide text-primary uppercase',
  }),
  contact: CONTACT,
};
