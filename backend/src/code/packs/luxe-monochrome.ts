import type { DesignPack, PackParts } from './types';
import { faqSection } from './website-shared';

/** BQ4.2 "Luxe monochrome": one hue, a deep forest green, in deep and pale tones; a classic serif with a light sans;
 * thin rules, wide letter-spaced labels and a lot of air. A full-bleed photo hero with the headline beneath, an
 * elegant two-column list and a quiet contact block. Premium and restrained, for studios, clinics and hospitality. */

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
      <header data-section-id="header" className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="container grid h-20 grid-cols-[1fr_auto] items-center gap-4 md:grid-cols-[1fr_auto_1fr]">
          <nav aria-label="Main" className="hidden gap-8 md:flex">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                aria-current={page.current ? 'page' : undefined}
                className="text-xs tracking-[0.25em] text-muted-foreground uppercase no-underline hover:text-foreground aria-[current=page]:text-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <Link
            to="/"
            className="truncate font-heading text-xl tracking-wide text-foreground no-underline md:col-start-2 md:text-2xl"
          >
            {name}
          </Link>
          <div data-header-actions className="flex items-center justify-end gap-4 justify-self-end text-sm">
            <Link
              to="/#contact"
              className="hidden border border-foreground px-5 py-2.5 text-xs tracking-[0.25em] text-foreground uppercase no-underline transition hover:bg-foreground hover:text-background md:inline-block"
            >
              Enquire
            </Link>
            <details className="relative md:hidden">
              <summary
                aria-label="Menu"
                className="flex size-11 cursor-pointer list-none items-center justify-center [&::-webkit-details-marker]:hidden"
              >
                <Menu className="size-5" strokeWidth={1.5} />
              </summary>
              <nav aria-label="Mobile" className="absolute top-14 right-0 w-60 border border-border bg-background p-2">
                {pages.map((page) => (
                  <Link
                    key={page.path}
                    to={page.path}
                    className="block px-3 py-3 text-xs tracking-[0.25em] text-foreground uppercase no-underline hover:bg-muted"
                  >
                    {page.label}
                  </Link>
                ))}
                <Link
                  to="/#contact"
                  className="mt-1 block bg-primary px-3 py-3 text-center text-xs tracking-[0.25em] text-primary-foreground uppercase no-underline"
                >
                  Enquire
                </Link>
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer data-section-id="footer" className="bg-primary text-primary-foreground">
        <div className="container space-y-10 py-16 text-center">
          <p className="font-heading text-3xl tracking-wide md:text-4xl">{name}</p>
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-8 gap-y-3">
            {pages.map((page) => (
              <Link
                key={page.path}
                to={page.path}
                className="text-xs tracking-[0.25em] text-primary-foreground uppercase no-underline hover:text-primary-foreground"
              >
                {page.label}
              </Link>
            ))}
          </nav>
          <p className="text-xs tracking-[0.2em] text-primary-foreground uppercase">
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
    <section data-section-id="hero">
      <img src="{{photo.wide.0}}" alt="{{alt.0}}" className="h-[62vh] min-h-96 w-full object-cover" />
      <div className="container grid gap-10 py-16 md:grid-cols-12 md:py-24">
        <div className="space-y-6 md:col-span-7">
          <p className="text-xs tracking-[0.3em] text-muted-foreground uppercase">{{type}}</p>
          <h1 className="font-heading text-4xl leading-[1.1] text-balance sm:text-5xl md:text-7xl">
            Quiet excellence, in every detail
          </h1>
        </div>
        <div className="flex flex-col justify-end gap-8 md:col-span-4 md:col-start-9">
          <p className="leading-relaxed text-muted-foreground">
            An unhurried, considered experience. We take the time to get everything exactly right, so you never have
            to think about it.
          </p>
          <Link
            to="/#contact"
            className="inline-flex h-12 w-fit items-center bg-primary px-8 text-xs tracking-[0.25em] text-primary-foreground uppercase no-underline transition hover:bg-foreground"
          >
            Make an enquiry
          </Link>
        </div>
      </div>
    </section>
  );
}
`;

const SERVICES = `const services = [
  { title: 'Consultation', text: 'A private conversation to understand exactly what you would like.' },
  { title: 'Signature service', text: 'Our complete offering, with every detail attended to.' },
  { title: 'Ongoing care', text: 'A standing arrangement, for those who expect consistency.' },
  { title: 'Bespoke requests', text: 'Something particular in mind? We would be glad to arrange it.' },
];

export default function Services() {
  return (
    <section data-section-id="services" id="services" className="bg-muted py-24 md:py-32">
      <div className="container grid gap-14 md:grid-cols-12">
        <div className="space-y-4 md:col-span-4">
          <p className="text-xs tracking-[0.3em] text-muted-foreground uppercase">Services</p>
          <h2 className="font-heading text-4xl leading-tight text-balance md:text-5xl">What we offer</h2>
        </div>
        <dl className="grid gap-x-12 md:col-span-8 md:grid-cols-2">
          {services.map((service) => (
            <div key={service.title} className="reveal space-y-3 border-t border-foreground/20 py-8">
              <dt className="font-heading text-2xl">{service.title}</dt>
              <dd className="leading-relaxed text-muted-foreground">{service.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
`;

const ABOUT = `export default function About() {
  return (
    <section data-section-id="about" id="about" className="py-24 md:py-32">
      <div className="container grid items-center gap-14 md:grid-cols-12">
        <div className="space-y-8 md:col-span-5">
          <p className="text-xs tracking-[0.3em] text-muted-foreground uppercase">Our philosophy</p>
          <h2 className="font-heading text-4xl leading-tight text-balance md:text-5xl">
            Fewer things, done beautifully
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            We have never tried to be the biggest. Instead we focus on care, on craft and on the small details that
            make the difference, for every single client.
          </p>
        </div>
        <img
          src="{{photo.1}}"
          alt="{{alt.1}}"
          className="aspect-[4/5] w-full object-cover md:col-span-6 md:col-start-7"
        />
      </div>
    </section>
  );
}
`;

const PROCESS = `const steps = [
  { title: 'Enquire', text: 'Tell us a little about what you have in mind.' },
  { title: 'Consult', text: 'We discuss the details and confirm everything in writing.' },
  { title: 'Enjoy', text: 'We take care of the rest, quietly and carefully.' },
];

export default function Process() {
  return (
    <section data-section-id="process" className="border-y border-border py-24 md:py-32">
      <div className="container">
        <ol className="grid gap-12 md:grid-cols-3 md:gap-0 md:divide-x md:divide-border">
          {steps.map((step, index) => (
            <li key={step.title} className="reveal space-y-4 text-center md:px-10">
              <span className="font-heading text-sm tracking-[0.3em] text-muted-foreground">
                {'I'.repeat(index + 1)}
              </span>
              <h3 className="font-heading text-3xl">{step.title}</h3>
              <p className="mx-auto max-w-xs leading-relaxed text-muted-foreground">{step.text}</p>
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
    <section data-section-id="contact" id="contact" className="py-24 md:py-32">
      <div className="container max-w-3xl space-y-12">
        <div className="space-y-5 text-center">
          <p className="text-xs tracking-[0.3em] text-muted-foreground uppercase">Enquiries</p>
          <h2 className="font-heading text-4xl leading-tight text-balance md:text-5xl">We look forward to hearing from you</h2>
        </div>
        <LeadForm formKey="contact" submitLabel="Send enquiry" />
      </div>
    </section>
  );
}
`;

export const LUXE_MONOCHROME: DesignPack = {
  id: 'luxe-monochrome',
  name: 'Luxe monochrome',
  kind: 'website',
  feel: 'sharp',
  direction: 'luxe monochrome',
  description:
    'One deep forest green in deep and pale tones, Libre Baskerville headings with Raleway text, no corners, thin rules and wide letter-spaced uppercase labels, airy spacing. A centred-logo header, a full-bleed photo with the headline beneath, an elegant two-column services list, a roman-numeral process row and a centred enquiry form.',
  fits: [
    'upscale',
    'luxury',
    'luxurious',
    'premium',
    'elegant',
    'high-end',
    'high end',
    'exclusive',
    'boutique',
    'salon',
    'beauty',
    'hair',
    'bridal',
    'wedding',
    'jewel*',
    'fashion',
    'couture',
    'interior',
    'aesthetic',
    'skincare',
    'fragrance',
    'watch*',
    'handbag*',
    'leather',
    'perfume*',
    'silk',
    'cashmere',
    'eyewear',
    'sunglass*',
    'dress*',
  ],
  theme: {
    preset: 'luxe-monochrome',
    colors: {
      primary: '#1f3b2d',
      primaryForeground: '#f3f1ea',
      secondary: '#1f3b2d',
      accent: '#a88b5a',
      background: '#f8f7f2',
      surface: '#ecebe2',
      foreground: '#1b211d',
      muted: '#5d655f',
      border: '#d9d8cc',
    },
    fonts: { heading: 'libre-baskerville', body: 'raleway' },
    radius: 'none',
    buttonStyle: 'solid',
    density: 'airy',
  },
  photoQueries: ['elegant minimal interior', 'luxury calm detail'],
  files: {},
};

/** PROTOTYPE-QUALITY-PLAN PQ5.2: this look's header, footer and sections, as blocks (`code/blocks`). */
export const LUXE_MONOCHROME_PARTS: PackParts = {
  layout: LAYOUT,
  hero: HERO,
  services: SERVICES,
  story: ABOUT,
  steps: PROCESS,
  faq: faqSection({
    sectionClass: 'bg-muted py-24 md:py-32',
    headingClass: 'font-heading text-4xl leading-tight md:text-5xl',
    eyebrowClass: 'text-xs tracking-[0.3em] text-muted-foreground uppercase',
  }),
  contact: CONTACT,
};
