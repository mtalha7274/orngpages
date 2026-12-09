import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** BQ4.2 "Vivid modern": a saturated cobalt on white, a geometric display face, pill buttons, a split photo hero,
 * bento services and big index numerals. Energetic and current, for trades and services that want to look sharp. */

const LAYOUT = `import type { ReactNode } from 'react';
import { Link, usePages, useSite } from '@orngpages/site-kit';
import { ArrowRight, Menu } from 'lucide-react';
import { Button } from './components/ui/button';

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
      <header
        data-section-id="header"
        className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md"
      >
        <div className="container flex h-16 items-center gap-6">
          <Link
            to="/"
            className="min-w-0 truncate font-heading text-xl font-bold tracking-tight text-foreground no-underline"
          >
            {name}
          </Link>
          <nav aria-label="Main" className="ml-auto hidden items-center gap-1 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="rounded-full px-3.5 py-2 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <div data-header-actions className="ml-auto flex shrink-0 items-center gap-3 text-sm md:ml-0">
            <Button asChild size="sm" className="hidden md:inline-flex">
              <Link to="/#contact">
                Get a quote <ArrowRight />
              </Link>
            </Button>
            <details className="group relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full border border-border [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" />
              </summary>
              <nav
                aria-label="Mobile"
                className="absolute top-14 right-0 w-60 rounded-2xl border border-border bg-background p-2 shadow-xl"
              >
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block rounded-xl px-3 py-2.5 text-sm font-medium text-foreground no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block rounded-xl bg-primary px-3 py-2.5 text-center text-sm font-semibold text-primary-foreground no-underline"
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
      <footer data-section-id="footer" className="border-t border-border bg-muted/50">
        <div className="container flex flex-col gap-8 py-12 md:flex-row md:items-end md:justify-between">
          <div className="space-y-2">
            <p className="font-heading text-xl font-bold tracking-tight">{name}</p>
            <p className="text-sm text-muted-foreground">
              © {year} {name}
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                className="text-muted-foreground no-underline hover:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
`;

const HERO = `import { Link } from '@orngpages/site-kit';
import { ArrowRight, Check, MessageCircle } from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';

const points = ['Clear prices up front', 'Quick, friendly replies', 'Work we stand behind'];

export default function Hero() {
  return (
    <section data-section-id="hero" className="relative overflow-hidden">
      <div className="pointer-events-none absolute -top-40 -right-40 size-[36rem] rounded-full bg-primary/10 blur-3xl" />
      <div className="container relative grid items-center gap-12 py-16 md:grid-cols-[1.1fr_1fr] md:py-24 lg:gap-20">
        <div className="space-y-7">
          <Badge variant="soft" className="px-3 py-1 text-sm">
            {{type}}
          </Badge>
          <h1 className="font-heading text-4xl leading-[1.02] font-bold tracking-tight text-balance sm:text-5xl md:text-6xl lg:text-7xl">
            Done properly, <span className="text-primary">the first time.</span>
          </h1>
          <p className="max-w-xl text-lg text-pretty text-muted-foreground md:text-xl">
            Reliable, friendly service with clear prices and no surprises. Tell us what you need and we will take it
            from there.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/#contact">
                Get a free quote <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/#services">See what we do</Link>
            </Button>
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 pt-2 text-sm font-medium">
            {points.map((point) => (
              <li key={point} className="flex items-center gap-2">
                <span className="flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-3" strokeWidth={3} />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative">
          <img
            src="{{photo.wide.0}}"
            alt="{{alt.0}}"
            className="aspect-[4/5] w-full rounded-[2rem] object-cover shadow-2xl shadow-primary/20 md:aspect-[5/6]"
          />
          <div className="absolute -bottom-6 -left-4 flex max-w-64 items-center gap-3 rounded-2xl border border-border bg-background p-4 shadow-xl md:-left-10">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-accent/20 text-foreground">
              <MessageCircle className="size-5" />
            </span>
            <p className="text-sm leading-snug">
              <span className="block font-semibold">Questions first?</span>
              <span className="text-muted-foreground">Ask away, no obligation.</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `import { CalendarCheck, ClipboardList, Sparkles, Wrench } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';

const services = [
  {
    icon: ClipboardList,
    title: 'Free assessment',
    text: 'We look at what you need, answer your questions and give you a clear, fixed price.',
  },
  {
    icon: Sparkles,
    title: 'Full service',
    text: 'Everything handled from start to finish, to a standard you will notice.',
  },
  {
    icon: CalendarCheck,
    title: 'Regular care',
    text: 'A schedule that suits you, so things stay in great shape all year.',
  },
  {
    icon: Wrench,
    title: 'Repairs',
    text: 'Something not right? We find the cause and fix it properly.',
  },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="bg-muted/50 py-20 md:py-28">
      <div className="container space-y-12">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-3">
            <p className="text-sm font-semibold tracking-wide text-primary uppercase">What we do</p>
            <h2 className="max-w-xl font-heading text-4xl font-bold tracking-tight text-balance md:text-5xl">
              Everything you need, in one place
            </h2>
          </div>
          <p className="max-w-sm text-muted-foreground">
            Pick one service or let us take care of all of it. Either way you get the same care.
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col justify-between gap-10 rounded-[1.75rem] bg-primary p-8 text-primary-foreground sm:col-span-2 lg:col-span-1 lg:row-span-2">
            <p className="font-heading text-3xl leading-tight font-bold text-balance">
              One team, start to finish.
            </p>
            <p className="text-primary-foreground">
              No juggling contractors. You get one point of contact and work that fits together.
            </p>
          </div>
          {services.map((service) => (
            <Card key={service.title} className="reveal gap-4 rounded-[1.75rem] transition hover:-translate-y-0.5 hover:shadow-md">
              <CardHeader className="gap-4">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <service.icon className="size-6" />
                </span>
                <CardTitle className="text-xl">{service.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <CardDescription className="text-base">{service.text}</CardDescription>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const ABOUT = `const values = [
  { title: 'Straight answers', text: 'You always know what is happening and what it costs.' },
  { title: 'Careful work', text: 'We treat your place like our own and leave it tidy.' },
  { title: 'On time', text: 'We turn up when we say we will, every time.' },
];

export default function About() {
  return (
    <section data-section-id="about" id="about" className="py-20 md:py-28">
      <div className="container grid items-center gap-12 md:grid-cols-2 lg:gap-20">
        <img
          src="{{photo.1}}"
          alt="{{alt.1}}"
          className="aspect-[4/3] w-full rounded-[2rem] object-cover md:order-last"
        />
        <div className="space-y-8">
          <div className="space-y-4">
            <p className="text-sm font-semibold tracking-wide text-primary uppercase">About us</p>
            <h2 className="font-heading text-4xl font-bold tracking-tight text-balance md:text-5xl">
              A small team that cares about the details
            </h2>
            <p className="text-lg text-muted-foreground">
              We started this business to do the job the way we would want it done for us: properly, honestly and
              without fuss. That is still how we work today.
            </p>
          </div>
          <dl className="grid gap-6 sm:grid-cols-3">
            {values.map((value, index) => (
              <div key={value.title} className="reveal space-y-2">
                <dt className="font-heading text-4xl font-bold text-primary">0{index + 1}</dt>
                <dd className="space-y-1">
                  <p className="font-semibold">{value.title}</p>
                  <p className="text-sm text-muted-foreground">{value.text}</p>
                </dd>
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
  { title: 'Tell us what you need', text: 'Send a message or call. A few details are enough to start.' },
  { title: 'Get a clear price', text: 'We confirm the job and the price before any work begins.' },
  { title: 'Relax, it is handled', text: 'We do the work, tidy up and check you are happy.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="bg-foreground py-20 text-background md:py-28">
      <div className="container space-y-12">
        <h2 className="max-w-2xl font-heading text-4xl font-bold tracking-tight text-balance md:text-5xl">
          How it works
        </h2>
        <ol className="grid gap-8 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal space-y-4 border-t border-background/20 pt-6">
              <span className="flex size-12 items-center justify-center rounded-full bg-primary font-heading text-lg font-bold text-primary-foreground">
                {index + 1}
              </span>
              <h3 className="font-heading text-2xl font-semibold">{step.title}</h3>
              <p className="text-background/70">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
`;

const CONTACT = `import { LeadForm } from '@orngpages/site-kit';
import { Clock, MessageSquare } from 'lucide-react';

export default function Contact() {
  return (
    <section data-section-id="contact" id="contact" className="py-20 md:py-28">
      <div className="container">
        <div className="grid gap-10 overflow-hidden rounded-[2rem] bg-primary p-8 text-primary-foreground md:grid-cols-2 md:p-14">
          <div className="space-y-6">
            <h2 className="font-heading text-4xl font-bold tracking-tight text-balance md:text-5xl">
              Get your free quote
            </h2>
            <p className="max-w-md text-lg text-primary-foreground">
              Tell us a little about what you need. We will get back to you with a clear price and the next steps.
            </p>
            <ul className="space-y-3 text-primary-foreground">
              <li className="flex items-center gap-3">
                <MessageSquare className="size-5" /> A real person reads every message
              </li>
              <li className="flex items-center gap-3">
                <Clock className="size-5" /> No obligation, no pressure
              </li>
            </ul>
          </div>
          <div className="rounded-2xl bg-background p-6 text-foreground shadow-xl md:p-8">
            <LeadForm formKey="contact" submitLabel="Send my request" />
          </div>
        </div>
      </div>
    </section>
  );
}
`;

export const VIVID_MODERN: DesignPack = {
  id: 'vivid-modern',
  name: 'Vivid modern',
  kind: 'website',
  feel: 'soft',
  direction: 'vivid modern',
  description:
    'A saturated cobalt primary on white with an amber accent, Outfit headings and Inter body text, pill buttons and generous radius. A split hero with a large photo and a floating card, a bento grid of services with one solid primary tile, big index numerals, a dark "how it works" band and a primary-coloured contact panel.',
  fits: [
    'modern',
    'bright',
    'vibrant',
    'fresh',
    'tech',
    'cleaning',
    'cleaner',
    'pool',
    'solar',
    'hvac',
    'landscap*',
    'contractor',
    'repair*',
    'install*',
    'removal*',
    'moving',
    'tradesperson',
    'handyman',
  ],
  theme: {
    preset: 'vivid-modern',
    colors: {
      primary: '#1d4ed8',
      primaryForeground: '#ffffff',
      secondary: '#0b1220',
      accent: '#f59e0b',
      background: '#ffffff',
      surface: '#f3f6fc',
      foreground: '#0b1220',
      muted: '#556074',
      border: '#e2e8f2',
    },
    fonts: { heading: 'outfit', body: 'inter' },
    radius: 'lg',
    buttonStyle: 'pill',
    density: 'comfortable',
  },
  photoQueries: ['bright modern home', 'friendly professional at work'],
  files: {},
};

/** PROTOTYPE-QUALITY-PLAN PQ5.2: this look's header, footer and sections, as blocks (`code/blocks`). */
export const VIVID_MODERN_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'bg-muted/50 py-20 md:py-28',
    headingClass: 'font-heading text-4xl font-bold tracking-tight md:text-5xl',
    eyebrowClass: 'text-sm font-semibold tracking-wide text-primary uppercase',
  }),
  contact: CONTACT,
};
