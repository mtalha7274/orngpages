import type { SectionBlock } from './types';

/**
 * PQ5.2: blocks no look had, written only with the theme's tokens (`feel: 'any'`), so they sit in every look. Reviews
 * and menus are the owner's facts: those blocks start empty and render nothing until the AI fills them with what the
 * owner gave (never invented, BQ5), so a starter site leaves them out.
 */

const EYEBROW = 'text-sm font-semibold tracking-widest text-primary uppercase';
const HEADING = 'font-heading text-4xl font-semibold tracking-tight text-balance md:text-5xl';
const BUTTON =
  'inline-flex h-12 items-center gap-2 rounded-button bg-primary px-7 font-semibold text-primary-foreground no-underline transition hover:brightness-95';

const GALLERY_GRID = `const photos = [
  { src: '{{photo.0}}', alt: '{{alt.0}}' },
  { src: '{{photo.1}}', alt: '{{alt.1}}' },
  { src: '{{photo.2}}', alt: '{{alt.2}}' },
];

export default function Gallery() {
  return (
    <section data-section-id="gallery" id="gallery" className="py-20 md:py-28">
      <div className="container space-y-10">
        <div className="max-w-2xl space-y-3">
          <p className="${EYEBROW}">A closer look</p>
          <h2 className="${HEADING}">See what we do</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-3 md:grid-rows-2">
          {photos.map((photo, index) => (
            <img
              key={photo.src}
              src={photo.src}
              alt={photo.alt}
              loading="lazy"
              className={
                index === 0
                  ? 'reveal aspect-[4/3] w-full rounded-card object-cover md:col-span-2 md:row-span-2 md:aspect-auto md:h-full'
                  : 'reveal aspect-[4/3] w-full rounded-card object-cover'
              }
            />
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const GALLERY_STRIP = `const photos = [
  { src: '{{photo.0}}', alt: '{{alt.0}}', caption: 'In the making' },
  { src: '{{photo.1}}', alt: '{{alt.1}}', caption: 'The details' },
  { src: '{{photo.2}}', alt: '{{alt.2}}', caption: 'Finished with care' },
  { src: '{{photo.3}}', alt: '{{alt.3}}', caption: 'Ready for you' },
];

export default function Gallery() {
  return (
    <section data-section-id="gallery" id="gallery" className="border-y border-border bg-card py-20 md:py-28">
      <div className="container space-y-10">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <h2 className="${HEADING} max-w-xl">A look inside</h2>
          <p className="max-w-sm text-muted-foreground">A few moments from an ordinary day with us.</p>
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {photos.map((photo) => (
            <figure key={photo.src} className="reveal space-y-3">
              <img src={photo.src} alt={photo.alt} loading="lazy" className="aspect-[3/4] w-full rounded-card object-cover" />
              <figcaption className="text-sm text-muted-foreground">{photo.caption}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const CTA_BAND = `import { Link } from '@orngpages/site-kit';
import { ArrowRight } from 'lucide-react';

export default function CallToAction() {
  return (
    <section data-section-id="cta" className="bg-foreground py-20 text-background md:py-24">
      <div className="container flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
        <div className="max-w-2xl space-y-3">
          <h2 className="font-heading text-4xl font-semibold tracking-tight text-balance md:text-5xl">Ready when you are</h2>
          <p className="text-lg text-background/80">Tell us what you need and we will take it from there.</p>
        </div>
        <Link to="/#contact" className="${BUTTON} shrink-0">
          Get in touch <ArrowRight className="size-4" />
        </Link>
      </div>
    </section>
  );
}
`;

const CTA_SPLIT = `import { Link } from '@orngpages/site-kit';

export default function CallToAction() {
  return (
    <section data-section-id="cta" className="py-20 md:py-28">
      <div className="container grid items-center gap-10 overflow-hidden rounded-card bg-card md:grid-cols-2 md:gap-0">
        <img src="{{photo.wide.0}}" alt="{{alt.0}}" loading="lazy" className="aspect-[4/3] h-full w-full object-cover" />
        <div className="space-y-5 px-6 pb-10 md:p-14">
          <p className="${EYEBROW}">Let's talk</p>
          <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance md:text-4xl">Something in mind? We would love to help.</h2>
          <p className="text-muted-foreground">Send a message with a few details and we will reply personally.</p>
          <Link to="/#contact" className="${BUTTON}">
            Send a message
          </Link>
        </div>
      </div>
    </section>
  );
}
`;

const CTA_CARD = `import { Link } from '@orngpages/site-kit';

export default function CallToAction() {
  return (
    <section data-section-id="cta" className="py-20 md:py-28">
      <div className="container">
        <div className="mx-auto max-w-3xl space-y-6 rounded-card bg-primary px-6 py-14 text-center text-primary-foreground md:px-14">
          <h2 className="font-heading text-4xl font-semibold tracking-tight text-balance md:text-5xl">Let's make it happen</h2>
          <p className="mx-auto max-w-xl text-lg text-primary-foreground">One message is all it takes to get started.</p>
          <Link
            to="/#contact"
            className="inline-flex h-12 items-center rounded-button bg-background px-7 font-semibold text-foreground no-underline transition hover:brightness-95"
          >
            Get in touch
          </Link>
        </div>
      </div>
    </section>
  );
}
`;

const VISIT = `import { LeadForm } from '@orngpages/site-kit';

/** Opening hours as the owner gave them, e.g. { days: 'Monday to Friday', time: '9am to 6pm' }. Empty hides them. */
const hours: { days: string; time: string }[] = [];

export default function Contact() {
  return (
    <section data-section-id="contact" id="contact" className="bg-card py-20 md:py-28">
      <div className="container grid gap-12 md:grid-cols-2 md:gap-16">
        <div className="space-y-6">
          <p className="${EYEBROW}">Visit us</p>
          <h2 className="${HEADING}">Come and say hello</h2>
          <p className="max-w-md text-lg text-muted-foreground">Drop by, or send us a message and we will get back to you soon.</p>
          {hours.length > 0 && (
            <dl className="max-w-md divide-y divide-border border-y border-border">
              {hours.map((row) => (
                <div key={row.days} className="flex justify-between gap-6 py-3">
                  <dt className="font-medium">{row.days}</dt>
                  <dd className="text-muted-foreground">{row.time}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="rounded-card border border-border bg-background p-6 md:p-8">
          <LeadForm formKey="contact" submitLabel="Send message" />
        </div>
      </div>
    </section>
  );
}
`;

const REVIEWS_NOTE = `/** Reviews the owner gave, word for word, with the name they allow. Never invented: while it's empty nothing shows. */
const reviews: { quote: string; name: string; detail?: string }[] = [];`;

const TESTIMONIALS_CARDS = `${REVIEWS_NOTE}

export default function Testimonials() {
  if (reviews.length === 0) {
    return null;
  }
  return (
    <section data-section-id="testimonials" id="reviews" className="py-20 md:py-28">
      <div className="container space-y-10">
        <h2 className="${HEADING} max-w-2xl">What people say</h2>
        <div className="grid gap-5 md:grid-cols-3">
          {reviews.map((review) => (
            <figure key={review.name} className="reveal flex flex-col justify-between gap-6 rounded-card border border-border bg-card p-6">
              <blockquote className="text-lg leading-relaxed">“{review.quote}”</blockquote>
              <figcaption>
                <span className="font-semibold">{review.name}</span>
                {review.detail && <span className="block text-sm text-muted-foreground">{review.detail}</span>}
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const TESTIMONIALS_FEATURE = `${REVIEWS_NOTE}

export default function Testimonials() {
  const [first, ...rest] = reviews;
  if (!first) {
    return null;
  }
  return (
    <section data-section-id="testimonials" id="reviews" className="bg-card py-20 md:py-28">
      <div className="container space-y-12">
        <figure className="mx-auto max-w-3xl space-y-6 text-center">
          <blockquote className="font-heading text-3xl leading-snug font-medium text-balance md:text-4xl">“{first.quote}”</blockquote>
          <figcaption className="text-muted-foreground">
            {first.name}
            {first.detail ? \`, \${first.detail}\` : ''}
          </figcaption>
        </figure>
        {rest.length > 0 && (
          <div className="grid gap-8 border-t border-border pt-10 md:grid-cols-2">
            {rest.map((review) => (
              <figure key={review.name} className="space-y-3">
                <blockquote className="leading-relaxed">“{review.quote}”</blockquote>
                <figcaption className="text-sm font-semibold">{review.name}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
`;

const TESTIMONIALS_BAND = `${REVIEWS_NOTE}

export default function Testimonials() {
  if (reviews.length === 0) {
    return null;
  }
  return (
    <section data-section-id="testimonials" id="reviews" className="bg-foreground py-20 text-background md:py-28">
      <div className="container grid gap-12 md:grid-cols-[1fr_2fr]">
        <h2 className="font-heading text-4xl font-semibold tracking-tight text-balance md:text-5xl">Kind words</h2>
        <div className="space-y-10">
          {reviews.map((review) => (
            <figure key={review.name} className="reveal space-y-3 border-l-2 border-primary pl-6">
              <blockquote className="text-xl leading-relaxed">“{review.quote}”</blockquote>
              <figcaption className="text-background/75">{review.name}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const MENU_NOTE = `/** The owner's own menu or price list: their dishes or services and their prices, never invented. While it's empty
 * nothing shows. */
const menu: { title: string; items: { name: string; description?: string; price?: string }[] }[] = [];`;

const MENU_COLUMNS = `${MENU_NOTE}

export default function PriceList() {
  if (menu.length === 0) {
    return null;
  }
  return (
    <section data-section-id="menu" id="menu" className="py-20 md:py-28">
      <div className="container space-y-12">
        <h2 className="${HEADING} text-center">Our menu</h2>
        <div className="grid gap-x-16 gap-y-12 md:grid-cols-2">
          {menu.map((group) => (
            <div key={group.title} className="space-y-5">
              <h3 className="font-heading text-2xl font-semibold">{group.title}</h3>
              <ul className="space-y-4">
                {group.items.map((item) => (
                  <li key={item.name}>
                    <div className="flex items-baseline gap-3">
                      <span className="font-medium">{item.name}</span>
                      <span aria-hidden="true" className="flex-1 border-b border-dotted border-border" />
                      {item.price && <span className="font-medium">{item.price}</span>}
                    </div>
                    {item.description && <p className="mt-1 text-sm text-muted-foreground">{item.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const MENU_CARDS = `${MENU_NOTE}

export default function PriceList() {
  if (menu.length === 0) {
    return null;
  }
  return (
    <section data-section-id="menu" id="menu" className="bg-card py-20 md:py-28">
      <div className="container space-y-10">
        <div className="max-w-2xl space-y-3">
          <p className="${EYEBROW}">Prices</p>
          <h2 className="${HEADING}">What it costs</h2>
        </div>
        <div className="grid gap-5 md:grid-cols-3">
          {menu.map((group) => (
            <div key={group.title} className="reveal space-y-4 rounded-card border border-border bg-background p-6">
              <h3 className="font-heading text-xl font-semibold">{group.title}</h3>
              <ul className="divide-y divide-border">
                {group.items.map((item) => (
                  <li key={item.name} className="flex justify-between gap-4 py-3">
                    <span>
                      {item.name}
                      {item.description && <span className="block text-sm text-muted-foreground">{item.description}</span>}
                    </span>
                    {item.price && <span className="shrink-0 font-semibold">{item.price}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const FEATURED_PRODUCTS = `import { Link, useQuery } from '@orngpages/site-kit';
import { ArrowRight } from 'lucide-react';
import ProductCard from '../components/ProductCard';

export default function FeaturedProducts() {
  const featured = useQuery('products', { where: { featured: true }, limit: 8 });
  const latest = useQuery('products', { limit: 8 });
  const products = featured.length >= 4 ? featured : latest;
  if (products.length === 0) {
    return null;
  }
  return (
    <section data-section-id="featured-products" id="featured" className="py-16 md:py-24">
      <div className="container space-y-8">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">Our favourites</h2>
          <Link to="/shop" className="inline-flex shrink-0 items-center gap-1 font-semibold text-foreground underline-offset-4 hover:underline">
            Shop all <ArrowRight className="size-4" />
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-4">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      </div>
    </section>
  );
}
`;

const CATEGORY_TILES = `import { useQuery } from '@orngpages/site-kit';

export default function Categories() {
  const categories = useQuery('categories');
  const products = useQuery('products');
  const tiles = categories
    .map((category) => {
      const inIt = products.filter((product) => product.category === category.id);
      return { category, count: inIt.length, image: inIt.find((product) => product.images?.[0])?.images?.[0] };
    })
    .filter((tile) => tile.count > 0);
  if (tiles.length < 2) {
    return null;
  }
  return (
    <section data-section-id="categories" id="categories" className="border-y border-border bg-card py-16 md:py-24">
      <div className="container space-y-8">
        <h2 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">Shop by category</h2>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {tiles.map(({ category, count, image }) => (
            <a key={category.id} href={\`/shop#\${category.slug ?? category.id}\`} className="group block space-y-3 text-foreground no-underline">
              {image ? (
                <img src={image} alt="" loading="lazy" className="aspect-square w-full rounded-card object-cover transition group-hover:brightness-95" />
              ) : (
                <div aria-hidden="true" className="aspect-square w-full rounded-card bg-muted" />
              )}
              <span className="block font-semibold">{category.name}</span>
              <span className="block text-sm text-muted-foreground">{count} {count === 1 ? 'item' : 'items'}</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
`;

export const SECTION_BLOCKS: readonly SectionBlock[] = [
  {
    kind: 'section',
    id: 'gallery-grid',
    slot: 'gallery',
    feel: 'any',
    name: 'Gallery',
    description: 'Three photos, one large beside two small.',
    source: GALLERY_GRID,
  },
  {
    kind: 'section',
    id: 'gallery-strip',
    slot: 'gallery',
    feel: 'any',
    name: 'Gallery',
    description: 'Four tall photos in a row, each with a short caption.',
    source: GALLERY_STRIP,
  },
  {
    kind: 'section',
    id: 'cta-band',
    slot: 'cta',
    feel: 'any',
    name: 'CallToAction',
    description: 'A dark full-width band with a headline and one button.',
    source: CTA_BAND,
  },
  {
    kind: 'section',
    id: 'cta-split',
    slot: 'cta',
    feel: 'any',
    name: 'CallToAction',
    description: 'A rounded panel: a photo on one side, a short pitch and a button on the other.',
    source: CTA_SPLIT,
  },
  {
    kind: 'section',
    id: 'cta-card',
    slot: 'cta',
    feel: 'any',
    name: 'CallToAction',
    description: 'A centred card in the brand colour with a headline and one button.',
    source: CTA_CARD,
  },
  {
    kind: 'section',
    id: 'contact-visit',
    slot: 'contact',
    feel: 'any',
    name: 'Contact',
    description:
      'Visit us: an intro, the opening hours (from the owner; hidden while empty) and the contact form.',
    source: VISIT,
  },
  {
    kind: 'section',
    id: 'testimonials-cards',
    slot: 'testimonials',
    feel: 'any',
    name: 'Testimonials',
    description: "The owner's real reviews as cards, three across. Empty until filled.",
    source: TESTIMONIALS_CARDS,
    ownerFacts: true,
  },
  {
    kind: 'section',
    id: 'testimonials-feature',
    slot: 'testimonials',
    feel: 'any',
    name: 'Testimonials',
    description:
      "One of the owner's real reviews large, the rest smaller below. Empty until filled.",
    source: TESTIMONIALS_FEATURE,
    ownerFacts: true,
  },
  {
    kind: 'section',
    id: 'testimonials-band',
    slot: 'testimonials',
    feel: 'any',
    name: 'Testimonials',
    description:
      "The owner's real reviews on a dark band, each with a rule beside it. Empty until filled.",
    source: TESTIMONIALS_BAND,
    ownerFacts: true,
  },
  {
    kind: 'section',
    id: 'menu-columns',
    slot: 'menu',
    feel: 'any',
    name: 'PriceList',
    description:
      "The owner's menu or price list in two columns with dotted leaders. Empty until filled.",
    source: MENU_COLUMNS,
    ownerFacts: true,
  },
  {
    kind: 'section',
    id: 'menu-cards',
    slot: 'menu',
    feel: 'any',
    name: 'PriceList',
    description: "The owner's prices as cards, one per group. Empty until filled.",
    source: MENU_CARDS,
    ownerFacts: true,
  },
  {
    kind: 'section',
    id: 'featured-products',
    slot: 'products',
    feel: 'any',
    name: 'FeaturedProducts',
    description:
      'The store: featured products (or the first eight) as ProductCards, with a link to the shop.',
    source: FEATURED_PRODUCTS,
    needsStore: true,
  },
  {
    kind: 'section',
    id: 'category-tiles',
    slot: 'categories',
    feel: 'any',
    name: 'Categories',
    description:
      'The store: a tile per category with a photo from its products, linking to it in the shop.',
    source: CATEGORY_TILES,
    needsStore: true,
  },
];
