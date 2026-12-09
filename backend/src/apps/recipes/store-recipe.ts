import {
  APP_SCHEMA_PATH,
  APP_SCHEMA_VERSION,
  APP_SETTINGS_PATH,
  type AppSchema,
  AppSchemaSchema,
  type AppSettings,
  DEFAULT_APP_SETTINGS,
} from '@repo/shared/app';
import { STYLES_PATH } from '@repo/shared';
import {
  blockById,
  PRODUCT_CARD_LOOKS,
  type ProductCardLook,
  type SectionBlock,
  seedOf,
  SHOP_GRID_SOURCE,
  STORE_HOME_LOOKS,
  type StoreHomeLook,
} from '../../code/blocks';
import type { FileEdit } from '../../code/code-store.service';
import { formatCode } from '../../code/convert/format';
import {
  addPageEdits,
  NAVBAR_PATH,
  readManifest,
  SiteEditError,
} from '../../code/tools/site-edits';

const LAYOUT_FILE = 'src/Layout.tsx';

/**
 * DYNAMIC-SITES-PLAN §19.1, DY2.1, DY3.1: the store recipe. One call writes the collections (categories, products and
 * their variants), the settings defaults, a `/shop` page (in the menu, with search and category links:
 * BUILDER-ENHANCEMENTS EN2), a product page per product (`/shop/<slug>`) with options and Add to cart, a product card
 * (with its own Add to cart, EN1), the `/cart`, `/checkout` and `/order` pages and a cart button in the
 * header, as one code version (one Undo). The AI then styles them like any page. A store made before DY3 gets the
 * missing parts (`storeUpgradeEdits`).
 */

export const SHOP_PATH = '/shop';
export const SHOP_FILE = 'src/pages/Shop.tsx';
export const PRODUCT_FILE = 'src/pages/Product.tsx';
export const PRODUCT_CARD_FILE = 'src/components/ProductCard.tsx';
export const STORE_CSS_FILE = 'src/components/store.css';
export const CART_PATH = '/cart';
export const CHECKOUT_PATH = '/checkout';
export const ORDER_PATH = '/order';
export const POLICIES_PATH = '/policies';

/** The collections the recipe adds. Rules: anyone sees active products and variants; only the owner changes anything;
 * product cost never leaves the owner side. */
export const STORE_COLLECTIONS: AppSchema['collections'] = {
  categories: {
    label: 'Categories',
    kind: 'content',
    block: 'categories',
    titleField: 'name',
    fields: {
      name: { type: 'text', required: true, max: 60 },
      slug: { type: 'slug', from: 'name' },
      description: { type: 'longText', max: 1000 },
    },
    rules: { list: 'true', view: 'true', create: 'owner', update: 'owner', delete: 'owner' },
    order: 'manual',
  },
  products: {
    label: 'Products',
    kind: 'content',
    block: 'products',
    titleField: 'name',
    fields: {
      name: { type: 'text', required: true, max: 120 },
      slug: { type: 'slug', from: 'name' },
      description: { type: 'markdown', max: 5000 },
      price: { type: 'money', required: true, min: 0 },
      compareAtPrice: { type: 'money', min: 0, label: 'Compare-at price' },
      images: { type: 'images', max: 8 },
      category: { type: 'relation', to: 'categories' },
      stock: { type: 'stock', help: 'Leave empty to not track stock' },
      sku: { type: 'text', max: 60, label: 'SKU' },
      active: { type: 'boolean', default: true, label: 'Show in the shop' },
      featured: { type: 'boolean', default: false },
      cost: { type: 'money', hidden: true, label: 'Cost (only you see it)' },
      options: {
        type: 'json',
        schema: 'product-options',
        label: 'Options',
        help: 'Like Size: S, M, L. Each combination is a variant.',
      },
    },
    rules: {
      list: 'active == true',
      view: 'active == true',
      create: 'owner',
      update: 'owner',
      delete: 'owner',
    },
    order: 'manual',
    pages: { path: `${SHOP_PATH}/:slug`, file: PRODUCT_FILE },
  },
  variants: {
    label: 'Variants',
    kind: 'content',
    block: 'variants',
    fields: {
      product: { type: 'relation', to: 'products', required: true },
      options: { type: 'json', schema: 'variant-options', label: 'Choice' },
      price: { type: 'money', min: 0, help: "Empty: the product's price" },
      stock: { type: 'stock', help: 'Leave empty to not track stock' },
      sku: { type: 'text', max: 60, label: 'SKU' },
      active: { type: 'boolean', default: true, label: 'For sale' },
    },
    rules: {
      list: 'active == true',
      view: 'active == true',
      create: 'owner',
      update: 'owner',
      delete: 'owner',
    },
    order: 'manual',
  },
};

const SHOP_SOURCE = `import { ShopSearch, useQuery } from '@orngpages/site-kit';
import ProductCard from '../components/ProductCard';

export default function Shop() {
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
    <>
      <section className="section">
        <div className="container stack">
          <div className="section-header stack">
            <h1>Shop</h1>
            <p className="lead">Browse what we make and sell.</p>
          </div>
          {products.length === 0 ? (
            <p className="muted">New products are on their way. Check back soon.</p>
          ) : (
            <ShopSearch products={products} categories={categories}>
              {groups.map((group) => (
                <div key={group.id} id={group.id} className="stack">
                  {group.name && groups.length > 1 && <h2>{group.name}</h2>}
                  <div className="grid shop-grid">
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
    </>
  );
}
`;

const PRODUCT_SOURCE = `import { Link, Markdown, Price, ProductOptions, useRecord, useRelated } from '@orngpages/site-kit';
import '../components/store.css';

export default function Product() {
  const product = useRecord('products');
  const category = useRelated('categories', product.category);
  const images = product.images ?? [];

  return (
    <>
      <section className="section">
        <div className="container split product">
          <div className="product-gallery">
            {images.length > 0 ? (
              images.map((src, index) => (
                <img key={src} src={src} alt={index === 0 ? product.name : ''} loading={index === 0 ? 'eager' : 'lazy'} />
              ))
            ) : (
              <div className="product-image-empty" aria-hidden="true" />
            )}
          </div>
          <div className="stack">
            {category && <p className="eyebrow">{category.name}</p>}
            <h1>{product.name}</h1>
            <Price value={product.price} compareAt={product.compareAtPrice} className="product-price" />
            <ProductOptions product={product} />
            <Markdown text={product.description} />
            <Link to="/shop" className="btn btn-secondary">
              Back to the shop
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
`;

const PRODUCT_CARD_SOURCE = `import { AddToCart, Price, type RecordOf } from '@orngpages/site-kit';
import './store.css';

export default function ProductCard({ product }: { product: RecordOf<'products'> }) {
  const image = product.images?.[0];
  const fewLeft = product.stock != null && product.stock > 0 && product.stock <= 5;
  return (
    <div className="card product-card">
      <a className="product-card-link" href={\`/shop/\${product.slug}\`}>
        <div className="product-card-photo">
          {image ? (
            <img src={image} alt={product.name} loading="lazy" />
          ) : (
            <div className="product-image-empty" aria-hidden="true" />
          )}
          {product.stock === 0 && <span className="product-badge">Sold out</span>}
        </div>
        <div className="stack product-card-body">
          <h3>{product.name}</h3>
          <Price value={product.price} compareAt={product.compareAtPrice} />
          {fewLeft && <span className="product-few-left">Only {product.stock} left</span>}
        </div>
      </a>
      <div className="product-card-add">
        <AddToCart product={product} />
      </div>
    </div>
  );
}
`;

const CART_SOURCE = `import { Cart } from '@orngpages/site-kit';

export default function CartPage() {
  return (
    <section className="section">
      <div className="container stack">
        <h1>Your cart</h1>
        <Cart />
      </div>
    </section>
  );
}
`;

const CHECKOUT_SOURCE = `import { Checkout, Link } from '@orngpages/site-kit';

export default function CheckoutPage() {
  return (
    <section className="section">
      <div className="container stack">
        <h1>Checkout</h1>
        <Checkout />
        <p className="muted">
          By placing an order you agree to our{' '}
          <Link to="/policies" className="underline underline-offset-4">
            store policies
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
`;

/** DY3.13: the store-policies example. What only the owner knows is marked \`data-placeholder\` (Next steps asks for it). */
const POLICIES_SOURCE = `import { useSite } from '@orngpages/site-kit';

export default function PoliciesPage() {
  const { name } = useSite();
  return (
    <section className="section">
      <div className="container-narrow prose stack">
        <h1>Store policies</h1>
        <p className="lead">How ordering from us works: paying, getting your order, returns and your details.</p>
        <h2>Who you're buying from</h2>
        <p>
          {name}, <span data-placeholder>your business's legal name if it's different, your address, and an email or
          phone number buyers can reach you on</span>.
        </p>

        <h2>Paying</h2>
        <p>
          You pay the way you chose at checkout; the details are on your order page and in your order email. If you
          pay by card, you pay on Stripe's secure page and we never see your card details. Your order is confirmed
          when we receive it; we'll contact you if anything is unavailable.
        </p>

        <h2>Pickup, delivery and shipping</h2>
        <p>
          Pickup orders are usually ready within <span data-placeholder>2 business days</span>. We'll email you when
          yours is ready.
        </p>
        <p>
          Local delivery and shipping times: <span data-placeholder>add your delivery area, days and shipping times</span>.
        </p>

        <h2>Cancelling an order</h2>
        <p>You can cancel an order until it's ready. Reply to your order email or get in touch.</p>

        <h2>Returns and refunds</h2>
        <p>
          We accept returns within <span data-placeholder>14 days</span> for unused items in their original condition.
          <span data-placeholder> List anything that can't be returned, like custom or perishable items.</span> Get in
          touch to start a return. Refunds are paid the way you paid us, once we have the item back. None of this
          affects your rights under the law, such as the right to cancel most online orders within 14 days of
          delivery where the law gives it.
        </p>

        <h2>Your details</h2>
        <p>
          When you order, we receive your name, email, phone number and address so we can fulfil and contact you about
          your order. We use them only for that, keep them as long as we need them for our records, and never sell them.
          Our website provider stores them on our behalf, and card payments are handled by Stripe. To see or delete
          your details, get in touch.
        </p>
      </div>
    </section>
  );
}
`;

const ORDER_SOURCE = `import { OrderStatus } from '@orngpages/site-kit';

export default function OrderPage() {
  return (
    <section className="section">
      <div className="container-narrow">
        <OrderStatus />
      </div>
    </section>
  );
}
`;

// AGENT-QUALITY-PLAN AQ4.3: the kit's .grid uses auto-fit, so a category with one product showed one card stretched
// across the page ("1 product per category, and that too on full screen", 2026-10-14). auto-fill keeps card-sized
// columns, and phones get two a row like any online store.
const STORE_CSS = `.grid.shop-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); }
@media (max-width: 40rem) { .grid.shop-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; } }
.product-card { display: flex; flex-direction: column; gap: 0; padding: 0; overflow: hidden; color: inherit; transition: box-shadow 0.3s ease; }
.product-card:hover { box-shadow: 0 12px 32px -16px rgb(0 0 0 / 0.25); }
.product-card-link { display: flex; flex: 1; flex-direction: column; color: inherit; text-decoration: none; }
.product-card-photo { position: relative; overflow: hidden; }
.product-card img, .product-card .product-image-empty { display: block; width: 100%; aspect-ratio: 4 / 5; object-fit: cover; transition: transform 0.5s ease; }
.product-card:hover img { transform: scale(1.03); }
.product-badge { position: absolute; top: 0.75rem; left: 0.75rem; padding: 0.25rem 0.625rem; border-radius: 999px; background: var(--c-bg); color: var(--c-fg); font-size: 0.75rem; font-weight: 600; }
.product-card-body { padding: 1rem 1.25rem 0.75rem; gap: 0.25rem; }
.product-card h3 { font-size: 1.05rem; margin: 0; }
.product-few-left { color: var(--c-muted); font-size: 0.8125rem; }
.product-card-add { padding: 0 1.25rem 1.25rem; }
@media (prefers-reduced-motion: reduce) { .product-card img { transition: none; } }
.product-image-empty { width: 100%; aspect-ratio: 1; background: color-mix(in srgb, var(--c-primary) 8%, transparent); border-radius: inherit; }
.product-gallery { display: grid; gap: 0.75rem; }
.product-gallery img { width: 100%; border-radius: var(--radius, 0.75rem); object-fit: cover; }
.price { display: inline-flex; gap: 0.5rem; align-items: baseline; font-weight: 600; }
.price-was { opacity: 0.6; font-weight: 400; }
.product-price { font-size: 1.5rem; }
.product-sold-out { color: var(--c-muted); font-weight: 600; }
`;

const HOME_FILE = 'src/pages/Home.tsx';
/** PROTOTYPE-QUALITY-PLAN PQ5.3: what a store's home page shows after its hero. */
const STORE_HOME_BLOCKS = ['featured-products', 'category-tiles'];

/** A site styled with Tailwind (every project since BQ2) gets the store's Tailwind pieces (PQ4.3). */
const usesTailwind = (files: ReadonlyMap<string, string>) =>
  files.get(STYLES_PATH)?.includes('@import "tailwindcss"') ?? false;

/** One of the product card's three looks, the same for a project every time. */
function cardLook(files: ReadonlyMap<string, string>): ProductCardLook {
  const looks = Object.keys(PRODUCT_CARD_LOOKS) as ProductCardLook[];
  return looks[
    seedOf(`${files.get('theme.json') ?? ''}${files.get('site.json') ?? ''}`) % looks.length
  ]!;
}

/** K3.8: one of the store home page's three intros, the same for a project every time (not tied to the card's). */
export function storeHomeLook(files: ReadonlyMap<string, string>): StoreHomeLook {
  const looks = Object.keys(STORE_HOME_LOOKS) as StoreHomeLook[];
  return looks[
    seedOf(`home:${files.get('theme.json') ?? ''}${files.get('site.json') ?? ''}`) % looks.length
  ]!;
}

/** EN15.D2: a new store's home page is the shop itself (a plain-CSS site; a Tailwind one gets an intro above it). */
const SHOP_HOME_SOURCE = `import Shop from './Shop';

export default function Home() {
  return <Shop />;
}
`;

/**
 * PQ5.3: the featured products and the categories as blocks right after the home page's hero, so a store's home page
 * shows what it sells from the start (a Tailwind site that had a home page before the store). BUILDER-ENHANCEMENTS
 * EN15.D2: a home page with no sections (a new store's design pack places none) becomes the shop itself. Nothing when
 * the home page has no `<Hero />` or already shows products.
 */
async function storeHomeEdits(
  files: ReadonlyMap<string, string>,
  tailwind: boolean,
): Promise<FileEdit[]> {
  const home = files.get(HOME_FILE);
  if (home !== undefined && !/<[A-Z]/.test(home)) {
    const source = tailwind ? STORE_HOME_LOOKS[storeHomeLook(files)] : SHOP_HOME_SOURCE;
    return [{ kind: 'write', path: HOME_FILE, content: await formatCode(source, HOME_FILE) }];
  }
  if (!tailwind) {
    return [];
  }
  const hero = home ? /<Hero\s*\/>/.exec(home) : null;
  const blocks = STORE_HOME_BLOCKS.map((id) => blockById(id) as SectionBlock);
  if (
    !home ||
    !hero ||
    /useQuery\(\s*['"]products['"]/.test(home) ||
    blocks.some(
      (block) => home.includes(`<${block.name}`) || files.has(`src/sections/${block.name}.tsx`),
    )
  ) {
    return [];
  }
  const imports = blocks.map((block) => `import ${block.name} from '../sections/${block.name}';`);
  const heroImport = /^import\s+Hero\s+from\s+'\.\.\/sections\/Hero';$/m.exec(home);
  const withImports = heroImport
    ? `${home.slice(0, heroImport.index + heroImport[0].length)}\n${imports.join('\n')}${home.slice(heroImport.index + heroImport[0].length)}`
    : `${imports.join('\n')}\n${home}`;
  const at = withImports.search(/<Hero\s*\/>/);
  const end = at + /<Hero\s*\/>/.exec(withImports)![0].length;
  const next = `${withImports.slice(0, end)}\n${blocks.map((block) => `<${block.name} />`).join('\n')}${withImports.slice(end)}`;
  return [
    ...(await Promise.all(
      blocks.map(async (block): Promise<FileEdit> => {
        const path = `src/sections/${block.name}.tsx`;
        return { kind: 'write', path, content: await formatCode(block.source, path) };
      }),
    )),
    { kind: 'write', path: HOME_FILE, content: await formatCode(next, HOME_FILE) },
  ];
}

/** Files after `edits`, so the next step builds on them. */
function applied(files: ReadonlyMap<string, string>, edits: FileEdit[]): Map<string, string> {
  const next = new Map(files);
  for (const edit of edits) {
    if (edit.kind === 'write') {
      next.set(edit.path, edit.content);
    } else if (edit.kind === 'delete') {
      next.delete(edit.path);
    }
  }
  return next;
}

/** Later writes to the same file replace earlier ones. */
function squash(edits: FileEdit[]): FileEdit[] {
  const last = new Map<string, number>();
  edits.forEach((edit, index) => {
    if (edit.kind === 'write' || edit.kind === 'delete') {
      last.set(edit.path, index);
    }
  });
  return edits.filter(
    (edit, index) =>
      (edit.kind !== 'write' && edit.kind !== 'delete') || last.get(edit.path) === index,
  );
}

/** Adds names to the file's `@orngpages/site-kit` import, or the import itself. */
export function withKitImport(source: string, names: string[]): string {
  const match = /import\s*\{([^}]*)\}\s*from\s*['"]@orngpages\/site-kit['"];?/.exec(source);
  if (match) {
    const existing = match[1]!
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const merged = [...new Set([...existing, ...names])];
    return source.replace(match[0], `import { ${merged.join(', ')} } from '@orngpages/site-kit';`);
  }
  return `import { ${names.join(', ')} } from '@orngpages/site-kit';\n${source}`;
}

/** Where the opening tag that starts at `from` ends (its `>`), skipping quoted text and `{…}` expressions; -1 if it
 * doesn't. */
function openingTagEnd(source: string, from: number): number {
  let quote: string | null = null;
  let depth = 0;
  for (let index = from + 1; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) {
      if (char === quote && source[index - 1] !== '\\') {
        quote = null;
      }
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0) {
      return index;
    }
  }
  return -1;
}

/**
 * BUILDER-QUALITY-PLAN BQ4.10: a design pack's header keeps its right-hand items (the call to action, the phone menu)
 * in one element marked `data-header-actions`. The cart goes first in it, beside them: dropped after the `</nav>` of a
 * grid header, it pushed the menu button onto a second row. Null when the source has no such element.
 */
export function cartButtonInHeaderActions(source: string): string | null {
  const marker = source.indexOf('data-header-actions');
  const open = marker === -1 ? -1 : source.lastIndexOf('<', marker);
  const end = open === -1 ? -1 : openingTagEnd(source, open);
  if (end === -1 || source[end - 1] === '/') {
    return null;
  }
  return `${source.slice(0, end + 1)}\n<CartButton />${source.slice(end + 1)}`;
}

/**
 * The cart button, next to the menu: first in the header's actions (a design pack's header), else after the header's
 * `</nav>` in the navbar (or the Layout). Null when there's no place it can go safely; the AI is then told to place it.
 */
function cartButtonEdit(files: ReadonlyMap<string, string>): FileEdit | null {
  for (const path of [NAVBAR_PATH, LAYOUT_FILE]) {
    const source = files.get(path);
    if (source === undefined) {
      continue;
    }
    if (source.includes('<CartButton')) {
      return null;
    }
    const inActions = cartButtonInHeaderActions(source);
    if (inActions !== null) {
      return { kind: 'write', path, content: withKitImport(inActions, ['CartButton']) };
    }
    const at = source.indexOf('</nav>');
    const end = at + '</nav>'.length;
    // Only as a sibling inside a parent element: a `<nav>` that is a component's whole return can't take one.
    if (at === -1 || !/^\s*<\/?[A-Za-z]/.test(source.slice(end))) {
      continue;
    }
    const content = withKitImport(`${source.slice(0, end)}\n<CartButton />${source.slice(end)}`, [
      'CartButton',
    ]);
    return { kind: 'write', path, content };
  }
  return null;
}

/** DY3.1: the store pages a site needs (cart, checkout, order), out of the menu, and the cart button. */
async function orderingEdits(
  files: ReadonlyMap<string, string>,
): Promise<{ edits: FileEdit[]; cartButtonPlaced: boolean }> {
  let current = new Map(files);
  const edits: FileEdit[] = [];
  const pages: { path: string; title: string; description: string; source: string }[] = [
    { path: CART_PATH, title: 'Cart', description: 'Your cart.', source: CART_SOURCE },
    {
      path: CHECKOUT_PATH,
      title: 'Checkout',
      description: 'Place your order.',
      source: CHECKOUT_SOURCE,
    },
    {
      path: ORDER_PATH,
      title: 'Your order',
      description: 'Your order and how to pay.',
      source: ORDER_SOURCE,
    },
    {
      path: POLICIES_PATH,
      title: 'Store policies',
      description: 'Paying, pickup, delivery, shipping, returns and your details.',
      source: POLICIES_SOURCE,
    },
  ];
  const existing = new Set(readManifest(current).pages.map((page) => page.path));
  for (const page of pages) {
    if (existing.has(page.path)) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- each page builds on the manifest the last one wrote
    const added = await addPageEdits(current, {
      path: page.path,
      title: page.title,
      description: page.description,
      inNav: false,
    });
    // eslint-disable-next-line no-await-in-loop
    const content = await formatCode(page.source, added.file);
    const pageEdits = added.edits.map((edit): FileEdit =>
      edit.kind === 'write' && edit.path === added.file
        ? { kind: 'write', path: edit.path, content }
        : edit,
    );
    edits.push(...pageEdits);
    current = applied(current, pageEdits);
  }
  const button = cartButtonEdit(current);
  if (button?.kind === 'write') {
    edits.push({ ...button, content: await formatCode(button.content, button.path) });
  }
  const placed = [...applied(current, button ? [button] : []).values()].some((source) =>
    source.includes('<CartButton'),
  );
  return { edits, cartButtonPlaced: placed };
}

export interface StoreRecipeResult {
  edits: FileEdit[];
  files: string[];
  /** A store made before DY3 that got its missing parts. */
  upgraded: boolean;
  /** False: the AI places `<CartButton />` in the header itself. */
  cartButtonPlaced: boolean;
}

function parseSchema(files: ReadonlyMap<string, string>): AppSchema {
  const existing = files.get(APP_SCHEMA_PATH);
  if (!existing) {
    return { version: APP_SCHEMA_VERSION, collections: {} };
  }
  const parsed = AppSchemaSchema.safeParse(JSON.parse(existing));
  if (!parsed.success) {
    throw new SiteEditError(
      `${APP_SCHEMA_PATH} has problems; fix them before adding the store.`,
      'Run check_app to see them.',
    );
  }
  return parsed.data;
}

const schemaEdit = (schema: AppSchema): FileEdit => ({
  kind: 'write',
  path: APP_SCHEMA_PATH,
  content: `${JSON.stringify(schema, null, 2)}\n`,
});

/**
 * DY3.1: a store from before ordering existed gets variants, the options field, the cart, checkout and order pages,
 * `<ProductOptions>` on the product page and the cart button. Nothing it already has is touched.
 */
async function storeUpgradeEdits(
  files: ReadonlyMap<string, string>,
  schema: AppSchema,
): Promise<StoreRecipeResult> {
  const [productsName, products] =
    Object.entries(schema.collections).find(([, collection]) => collection.block === 'products') ??
    [];
  if (!productsName || !products) {
    throw new Error('storeUpgradeEdits needs a products collection');
  }
  const hasVariants = Object.values(schema.collections).some(
    (collection) => collection.block === 'variants',
  );
  const edits: FileEdit[] = [];
  if (!hasVariants || !products.fields.options) {
    const variants = { ...STORE_COLLECTIONS.variants! };
    variants.fields = {
      ...variants.fields,
      product: { type: 'relation', to: productsName, required: true },
    };
    edits.push(
      schemaEdit({
        ...schema,
        collections: {
          ...schema.collections,
          [productsName]: {
            ...products,
            fields: {
              ...products.fields,
              options: products.fields.options ?? STORE_COLLECTIONS.products!.fields.options!,
            },
          },
          ...(hasVariants || schema.collections.variants ? {} : { variants }),
        },
      }),
    );
  }
  const productFile = products.pages?.file;
  const productSource = productFile ? files.get(productFile) : undefined;
  if (productFile && productSource !== undefined && !productSource.includes('<ProductOptions')) {
    // After the price, or before the description, or at the end of the product's details.
    const anchor =
      /<Price\b[^>]*\/>/.exec(productSource) ?? /<Markdown\b[^>]*\/>/.exec(productSource);
    if (anchor) {
      const insertAt = anchor[0].startsWith('<Price')
        ? anchor.index + anchor[0].length
        : anchor.index;
      const next = withKitImport(
        `${productSource.slice(0, insertAt)}\n<ProductOptions product={product} />\n${productSource.slice(insertAt)}`,
        ['ProductOptions'],
      );
      edits.push({
        kind: 'write',
        path: productFile,
        content: await formatCode(next, productFile),
      });
    }
  }
  const ordering = await orderingEdits(applied(files, edits));
  const all = squash([...edits, ...ordering.edits]);
  if (all.length === 0) {
    throw new SiteEditError(
      'This site already has a store with a cart and checkout.',
      'Change its pages with edit_file, products with the records tools, and store settings with update_store_settings.',
    );
  }
  return {
    edits: all,
    files: all.flatMap((edit) => (edit.kind === 'write' ? [edit.path] : [])),
    upgraded: true,
    cartButtonPlaced: ordering.cartButtonPlaced,
  };
}

/**
 * The recipe's file edits, applied by the caller as one version. A site that already has a store gets only what it's
 * missing; one with a `/shop` page of its own (or the recipe's files) is refused with what to do instead.
 */
export async function storeRecipeEdits(
  files: ReadonlyMap<string, string>,
  settings: Partial<AppSettings> = {},
): Promise<StoreRecipeResult> {
  const schema = parseSchema(files);
  if (Object.values(schema.collections).some((collection) => collection.block === 'products')) {
    return storeUpgradeEdits(files, schema);
  }
  const taken = Object.keys(STORE_COLLECTIONS).filter((name) => schema.collections[name]);
  if (taken.length > 0) {
    throw new SiteEditError(
      `This site already has collections named ${taken.join(' and ')}.`,
      'Rename them in app/schema.json first, then add the store.',
    );
  }
  for (const path of [PRODUCT_FILE, PRODUCT_CARD_FILE, STORE_CSS_FILE]) {
    if (files.has(path)) {
      throw new SiteEditError(
        `${path} already exists.`,
        'Rename or remove it first, then add the store.',
      );
    }
  }
  const page = await addPageEdits(files, {
    path: SHOP_PATH,
    title: 'Shop',
    description: 'Browse and buy our products.',
  });
  if (page.file !== SHOP_FILE) {
    throw new Error(`The shop page would be ${page.file}, expected ${SHOP_FILE}`);
  }
  const nextSchema: AppSchema = {
    ...schema,
    collections: { ...schema.collections, ...STORE_COLLECTIONS },
  };
  const tailwind = usesTailwind(files);
  const edits: FileEdit[] = [
    // The page addPageEdits wrote is replaced by the shop itself; its site.json entry and menu link stay.
    ...page.edits.filter((edit) => !(edit.kind === 'write' && edit.path === page.file)),
    {
      kind: 'write',
      path: SHOP_FILE,
      content: await formatCode(tailwind ? SHOP_GRID_SOURCE : SHOP_SOURCE, SHOP_FILE),
    },
    { kind: 'write', path: PRODUCT_FILE, content: await formatCode(PRODUCT_SOURCE, PRODUCT_FILE) },
    {
      kind: 'write',
      path: PRODUCT_CARD_FILE,
      content: await formatCode(
        tailwind ? PRODUCT_CARD_LOOKS[cardLook(files)] : PRODUCT_CARD_SOURCE,
        PRODUCT_CARD_FILE,
      ),
    },
    { kind: 'write', path: STORE_CSS_FILE, content: await formatCode(STORE_CSS, STORE_CSS_FILE) },
    schemaEdit(nextSchema),
    ...(await storeHomeEdits(files, tailwind)),
  ];
  // PROTOTYPE-QUALITY-PLAN PQ1.5: a new store prices in the business's own money, even on an app that has settings.
  const existingSettings = (() => {
    try {
      return JSON.parse(files.get(APP_SETTINGS_PATH) ?? 'null') as Partial<AppSettings> | null;
    } catch {
      return null;
    }
  })();
  if (!existingSettings || (settings.currency && existingSettings.currency !== settings.currency)) {
    edits.push({
      kind: 'write',
      path: APP_SETTINGS_PATH,
      content: `${JSON.stringify({ ...DEFAULT_APP_SETTINGS, ...existingSettings, ...settings }, null, 2)}\n`,
    });
  }
  const ordering = await orderingEdits(applied(files, edits));
  const all = squash([...edits, ...ordering.edits]);
  return {
    edits: all,
    files: all.flatMap((edit) => (edit.kind === 'write' ? [edit.path] : [])),
    upgraded: false,
    cartButtonPlaced: ordering.cartButtonPlaced,
  };
}
