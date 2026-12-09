/**
 * PROTOTYPE-QUALITY-PLAN PQ4.3: the store's own pieces for a Tailwind site, written by the store recipe: the shop page
 * as a grid (2 a row on phones, 3 or 4 on bigger screens) under search and category links (`ShopSearch`,
 * BUILDER-ENHANCEMENTS EN2), and the product card in three looks, each with Add to cart (EN1). The
 * home page's featured products and categories are section blocks (`sections.ts`). Older plain-CSS sites keep the
 * recipe's plain versions.
 */

export const SHOP_GRID_SOURCE = `import { ShopSearch, useQuery } from '@orngpages/site-kit';
import ProductCard from '../components/ProductCard';

export default function Shop({ embedded = false }: { embedded?: boolean }) {
  const categories = useQuery('categories');
  const products = useQuery('products');
  const groups = [
    ...categories.map((category) => ({
      id: category.slug ?? category.id,
      name: category.name,
      products: products.filter((product) => product.category === category.id),
    })),
    {
      id: 'more',
      name: categories.length > 0 ? 'More' : '',
      products: products.filter((product) => !categories.some((category) => category.id === product.category)),
    },
  ].filter((group) => group.products.length > 0);

  return (
    <section id="shop" className="scroll-mt-20 py-12 md:py-20">
      <div className="container space-y-8 md:space-y-10">
        {embedded ? (
          <h2 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">Shop all</h2>
        ) : (
          <div className="max-w-2xl space-y-3">
            <h1 className="font-heading text-4xl font-semibold tracking-tight md:text-5xl">Shop</h1>
            <p className="text-lg text-muted-foreground">Browse what we make and sell.</p>
          </div>
        )}
        {products.length === 0 ? (
          <p className="text-muted-foreground">New products are on their way. Check back soon.</p>
        ) : (
          <ShopSearch products={products} categories={categories}>
            {groups.map((group) => (
              <div key={group.id} id={group.id} className="scroll-mt-28 space-y-5">
                {group.name && groups.length > 1 && (
                  <h2 className="font-heading text-2xl font-semibold tracking-tight">{group.name}</h2>
                )}
                <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 md:gap-x-6 lg:grid-cols-4">
                  {group.products.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </div>
              </div>
            ))}
          </ShopSearch>
        )}
      </div>
    </section>
  );
}
`;

/** BUILDER-ENHANCEMENTS EN1, EN3: the photo, name and price link to the product page; Add to cart sits below that link
 * (never inside it). A badge on the photo says sold out or on sale; a quiet line says when few are left. */
const CARD_HEAD = `import { AddToCart, Price, type RecordOf } from '@orngpages/site-kit';

export default function ProductCard({ product }: { product: RecordOf<'products'> }) {
  const image = product.images?.[0];
  const soldOut = product.stock === 0;
  const fewLeft = product.stock != null && product.stock > 0 && product.stock <= 5;
  const onSale = (product.compareAtPrice ?? 0) > product.price;
  const badge = soldOut ? 'Sold out' : onSale ? 'Sale' : null;`;

const BADGE = `{badge && (
            <span className="absolute left-3 top-3 rounded-full bg-background/90 px-2.5 py-1 text-xs font-medium text-foreground shadow-sm backdrop-blur-sm">
              {badge}
            </span>
          )}`;

const PHOTO = (ratio: string, rounded: string) => `{image ? (
            <img
              src={image}
              alt={product.name}
              loading="lazy"
              className="${ratio} w-full ${rounded}object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
            />
          ) : (
            <div aria-hidden="true" className="${ratio} w-full ${rounded}bg-muted" />
          )}`;

/** The three looks of a product card: a framed card, a photo with plain text under it, and a photo on a tinted tile. */
export const PRODUCT_CARD_LOOKS = {
  framed: `${CARD_HEAD}
  return (
    <div className="group flex flex-col overflow-hidden rounded-card border border-border bg-card text-foreground transition-shadow duration-300 hover:shadow-lg">
      <a href={\`/shop/\${product.slug}\`} className="flex flex-1 flex-col text-foreground no-underline">
        <div className="relative overflow-hidden bg-muted">
          ${PHOTO('aspect-[4/5]', '')}
          ${BADGE}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-4 pb-3">
          <h3 className="font-medium leading-snug">{product.name}</h3>
          <Price value={product.price} compareAt={product.compareAtPrice} className="text-sm font-semibold tabular-nums" />
          {fewLeft && <span className="text-xs text-muted-foreground">Only {product.stock} left</span>}
        </div>
      </a>
      <div className="px-4 pb-4">
        <AddToCart product={product} />
      </div>
    </div>
  );
}
`,
  plain: `${CARD_HEAD}
  return (
    <div className="group flex flex-col gap-3">
      <a href={\`/shop/\${product.slug}\`} className="block space-y-3 text-foreground no-underline">
        <div className="relative overflow-hidden rounded-card bg-muted">
          ${PHOTO('aspect-[4/5]', '')}
          ${BADGE}
        </div>
        <div className="space-y-0.5">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-medium leading-snug">{product.name}</h3>
            <Price value={product.price} compareAt={product.compareAtPrice} className="shrink-0 text-sm font-medium tabular-nums" />
          </div>
          {fewLeft && <span className="block text-xs text-muted-foreground">Only {product.stock} left</span>}
        </div>
      </a>
      <AddToCart product={product} />
    </div>
  );
}
`,
  tile: `${CARD_HEAD}
  return (
    <div className="group flex flex-col gap-3 text-center">
      <a href={\`/shop/\${product.slug}\`} className="block space-y-3 text-foreground no-underline">
        <div className="relative overflow-hidden rounded-card bg-muted p-4 transition-colors duration-300 group-hover:bg-accent">
          ${PHOTO('aspect-square', 'rounded-control ')}
          ${BADGE}
        </div>
        <div className="space-y-0.5">
          <h3 className="font-semibold leading-snug">{product.name}</h3>
          <Price value={product.price} compareAt={product.compareAtPrice} className="text-sm text-muted-foreground tabular-nums" />
          {fewLeft && <span className="block text-xs text-muted-foreground">Only {product.stock} left</span>}
        </div>
      </a>
      <AddToCart product={product} />
    </div>
  );
}
`,
} as const;

export type ProductCardLook = keyof typeof PRODUCT_CARD_LOOKS;

/** The intro's shared reads: the site's name, its categories as a quiet line, and the first products' photos. */
const HOME_HEAD = `import { useQuery, useSite } from '@orngpages/site-kit';
import { ArrowRight } from 'lucide-react';
import Shop from './Shop';

export default function Home() {
  const { name } = useSite();
  const categories = useQuery('categories');
  const products = useQuery('products', { limit: 12 });
  const photos = [...new Set(products.map((product) => product.images?.[0]).filter(Boolean))] as string[];
  const kinds = categories.slice(0, 4).map((category) => category.name).join('\\u00a0· ');`;

const SHOP_NOW = (className: string) =>
  `<a href="#shop" className="inline-flex h-12 w-fit items-center gap-2 rounded-button px-7 font-semibold no-underline transition hover:brightness-95 ${className}">
            Shop now <ArrowRight className="size-4" />
          </a>`;

/**
 * K3.8 (2026-11-11 eval: four of five stores opened on the same bare grid under "Shop"): a new store's home page is
 * still the shop, under one of three intros chosen per project: the site's name over a product photo, beside a few
 * product photos, or centred on a tinted band. The categories are its line, so nothing in it is made up.
 */
export const STORE_HOME_LOOKS = {
  banner: `${HOME_HEAD}
  return (
    <>
      <section data-section-id="store-intro" className="relative isolate overflow-hidden bg-foreground">
        {photos[0] && <img src={photos[0]} alt="" className="absolute inset-0 -z-10 size-full object-cover" />}
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-t from-black/75 via-black/35 to-black/5" />
        <div className="container flex min-h-[460px] flex-col justify-end gap-5 py-12 md:min-h-[560px] md:py-16">
          {kinds && <p className="text-sm font-medium uppercase tracking-[0.18em] text-white/80">{kinds}</p>}
          <h1 className="max-w-3xl font-heading text-5xl font-semibold tracking-tight text-white md:text-7xl">{name}</h1>
          ${SHOP_NOW('bg-white text-black')}
        </div>
      </section>
      <Shop embedded />
    </>
  );
}
`,
  split: `${HOME_HEAD}
  return (
    <>
      <section data-section-id="store-intro" className="py-12 md:py-20">
        <div className="container grid items-center gap-10 md:grid-cols-2 md:gap-14">
          <div className="space-y-6">
            {kinds && <p className="text-sm font-semibold uppercase tracking-[0.16em] text-primary">{kinds}</p>}
            <h1 className="font-heading text-5xl font-semibold tracking-tight md:text-6xl">{name}</h1>
            ${SHOP_NOW('bg-primary text-primary-foreground')}
          </div>
          {photos.length > 0 && (
            <div className="grid grid-cols-2 gap-3 md:gap-4">
              {photos.slice(0, 4).map((photo, index) => (
                <img key={photo} src={photo} alt="" className={\`aspect-square w-full rounded-card object-cover \${index % 2 === 1 ? 'translate-y-6' : ''} \${index > 1 ? 'hidden md:block' : ''}\`} />
              ))}
            </div>
          )}
        </div>
      </section>
      <Shop embedded />
    </>
  );
}
`,
  centered: `${HOME_HEAD}
  return (
    <>
      <section data-section-id="store-intro" className="border-b border-border bg-muted py-16 md:py-24">
        <div className="container flex max-w-3xl flex-col items-center gap-6 text-center">
          {kinds && <p className="text-sm font-medium uppercase tracking-[0.18em] text-muted-foreground">{kinds}</p>}
          <h1 className="font-heading text-5xl font-semibold tracking-tight md:text-7xl">{name}</h1>
          ${SHOP_NOW('bg-primary text-primary-foreground')}
        </div>
        {photos.length >= 4 && (
          <div className="container mt-12 grid max-w-4xl grid-cols-4 gap-2 md:mt-14 md:gap-4">
            {photos.slice(0, 4).map((photo, index) => (
              <img key={photo} src={photo} alt="" className={\`aspect-[3/4] w-full rounded-card object-cover \${index % 2 === 1 ? 'md:translate-y-5' : ''}\`} />
            ))}
          </div>
        )}
      </section>
      <Shop embedded />
    </>
  );
}
`,
} as const;

export type StoreHomeLook = keyof typeof STORE_HOME_LOOKS;
