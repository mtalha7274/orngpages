import { describe, expect, it } from 'vitest';
import {
  catalogProblems,
  currencyProblem,
  renderedSource,
  type StoreCatalog,
  storeFileProblems,
  storeGuardRefusal,
  storeShape,
} from './store-contract';

const SITE = JSON.stringify({
  name: 'Lahore Bakery',
  pages: [
    { path: '/', file: 'src/pages/Home.tsx', title: 'Home' },
    { path: '/shop', file: 'src/pages/Shop.tsx', title: 'Shop' },
    { path: '/cart', file: 'src/pages/Cart.tsx', title: 'Cart' },
    { path: '/checkout', file: 'src/pages/Checkout.tsx', title: 'Checkout' },
    { path: '/order', file: 'src/pages/Order.tsx', title: 'Your order' },
  ],
});
const SCHEMA = JSON.stringify({
  version: 1,
  collections: {
    categories: { block: 'categories', fields: {} },
    products: {
      block: 'products',
      fields: {},
      pages: { path: '/shop/:slug', file: 'src/pages/Product.tsx' },
    },
  },
});

/** A store as the recipe and a good build leave it. */
function goodStore(): Map<string, string> {
  return new Map(
    Object.entries({
      'site.json': SITE,
      'app/schema.json': SCHEMA,
      'app/settings.json': JSON.stringify({
        version: 1,
        currency: 'PKR',
        timezone: 'Asia/Karachi',
      }),
      'src/Layout.tsx': `import { CartButton, Link } from '@orngpages/site-kit';
import Header from './components/Header';
export default function Layout({ children }) { return <><Header />{children}</>; }`,
      'src/components/Header.tsx': `import { CartButton } from '@orngpages/site-kit';
export default function Header() { return <header><div data-header-actions><CartButton /></div></header>; }`,
      'src/pages/Home.tsx': `import Hero from '../sections/Hero';
import Featured from '@/sections/Featured';
export default function Home() { return <><Hero /><Featured /></>; }`,
      'src/sections/Hero.tsx': `import { Link } from '@orngpages/site-kit';
export default function Hero() { return <section><Link to="/shop">Order a cake</Link></section>; }`,
      'src/sections/Featured.tsx': `import { useQuery } from '@orngpages/site-kit';
import ProductCard from '../components/ProductCard';
export default function Featured() { const products = useQuery('products', { limit: 8 }); return <div>{products.map((p) => <ProductCard key={p.id} product={p} />)}</div>; }`,
      'src/components/ProductCard.tsx': `import { AddToCart } from '@orngpages/site-kit';
export default function ProductCard({ product }) { return <div><a href={\`/shop/\${product.slug}\`}>{product.name}</a><AddToCart product={product} /></div>; }`,
      'src/pages/Shop.tsx': `import { useQuery } from '@orngpages/site-kit';
import ProductCard from '../components/ProductCard';
export default function Shop() { const products = useQuery('products'); return <div>{products.map((p) => <ProductCard key={p.id} product={p} />)}</div>; }`,
      'src/pages/Cart.tsx': 'export default function Cart() { return null; }',
      'src/pages/Checkout.tsx': 'export default function Checkout() { return null; }',
      'src/pages/Order.tsx': 'export default function Order() { return null; }',
    }),
  );
}

/** What the Lahore Bakery's first build ended with (2026-10-22). */
function lahoreBakery(): Map<string, string> {
  const files = goodStore();
  files.set('app/settings.json', JSON.stringify({ version: 1, currency: 'USD' }));
  files.set(
    'src/Layout.tsx',
    `import { Link } from '@orngpages/site-kit';
export default function Layout({ children }) { return <><header><Link to="/shop">Order a cake</Link></header>{children}</>; }`,
  );
  files.set(
    'src/pages/Home.tsx',
    `import Hero from '../sections/Hero';
export default function Home() { return <Hero />; }`,
  );
  files.set(
    'src/sections/Hero.tsx',
    `export default function Hero() { return <section><a href="/#contact">Get in touch</a></section>; }`,
  );
  files.set(
    'src/pages/Shop.tsx',
    `import { LeadForm, useQuery } from '@orngpages/site-kit';
export default function Shop() {
  const all = useQuery('products');
  const products = all.filter((product) => (product.images ?? []).length > 0);
  return <><div>{products.length}</div><LeadForm formKey="order" /></>;
}`,
  );
  return files;
}

const FULL: StoreCatalog = { active: 20, ready: 20, categoriesInUse: 4, emptyCategories: [] };

describe('the store contract (PROTOTYPE-QUALITY-PLAN PQ1.1)', () => {
  it('a store a buyer can buy from has no problems', () => {
    const files = goodStore();
    expect(storeFileProblems(files, storeShape(files)!)).toEqual([]);
    expect(catalogProblems(FULL, storeShape(files)!)).toEqual([]);
    expect(currencyProblem(files, 'PK')).toBeNull();
  });

  it('finds everything wrong with the Lahore Bakery', () => {
    const files = lahoreBakery();
    const store = storeShape(files)!;
    const problems = [
      ...storeFileProblems(files, store),
      ...catalogProblems(
        {
          active: 0,
          ready: 0,
          categoriesInUse: 0,
          emptyCategories: ['Birthday', 'Wedding', 'Custom'],
        },
        store,
      ),
      currencyProblem(files, 'PK'),
    ];
    expect(problems).toEqual([
      expect.stringContaining('The header has no cart button'),
      expect.stringContaining('hides products without photos'),
      // BUILDER-ENHANCEMENTS EN1.
      expect.stringContaining('The product cards have no Add to cart'),
      expect.stringContaining('The shop page has a form on it'),
      expect.stringContaining('The home page shows no products'),
      expect.stringContaining('Nothing on the home page goes to the shop'),
      expect.stringContaining('The shop has 0 products with a photo and a price'),
      expect.stringContaining(
        'These categories have no products, so their links lead nowhere: Birthday, Wedding, Custom',
      ),
      expect.stringContaining(
        'The store prices in USD, but the business is in Pakistan: set currency PKR',
      ),
    ]);
  });

  it('names the pages a store is missing', () => {
    const files = goodStore();
    files.set(
      'site.json',
      JSON.stringify({
        ...JSON.parse(SITE),
        pages: JSON.parse(SITE).pages.filter((page: { path: string }) => page.path !== '/cart'),
      }),
    );
    expect(storeFileProblems(files, storeShape(files)!)).toEqual([
      expect.stringContaining('missing its /cart page'),
    ]);
  });

  it('holds a shop being filled to the sample count, and products without a photo', () => {
    const store = storeShape(goodStore())!;
    expect(catalogProblems({ ...FULL, active: 6, ready: 6 }, store)).toEqual([
      expect.stringContaining('fill it to 8 to 12 sample products'),
    ]);
    expect(catalogProblems({ ...FULL, active: 22, ready: 20 }, store)).toEqual([
      expect.stringContaining('2 products have no photo or no price'),
    ]);
    expect(catalogProblems({ ...FULL, categoriesInUse: 1 }, store)).toEqual([
      expect.stringContaining('The products are in 1 category'),
    ]);
  });

  it("passes a new store's home page that is the shop itself (EN15.D2)", () => {
    const files = goodStore();
    files.set(
      'src/pages/Home.tsx',
      `import Shop from './Shop';
export default function Home() { return <Shop />; }`,
    );
    expect(
      storeFileProblems(files, storeShape(files)!).filter((problem) => /home page/i.test(problem)),
    ).toEqual([]);
  });

  it("leaves the currency alone when the country isn't known or isn't one we price in", () => {
    const files = lahoreBakery();
    expect(currencyProblem(files, undefined)).toBeNull();
    expect(currencyProblem(files, 'US')).toBeNull();
    expect(currencyProblem(files, 'JP')).toBeNull();
  });

  it('follows relative and @/ imports to what a page renders', () => {
    const source = renderedSource(goodStore(), 'src/pages/Home.tsx');
    expect(source).toContain("useQuery('products'");
    expect(source).toContain('to="/shop"');
  });

  it('a site without a store has no store', () => {
    const files = goodStore();
    files.delete('app/schema.json');
    expect(storeShape(files)).toBeNull();
  });
});

describe('what the AI may not take away from a store (PQ1.2)', () => {
  it('refuses a header rewrite that drops the cart button', () => {
    const before = goodStore();
    const after = new Map(before);
    after.set(
      'src/components/Header.tsx',
      'export default function Header() { return <header><nav /></header>; }',
    );
    expect(storeGuardRefusal(before, after)?.hint).toContain('Keep <CartButton />');
  });

  it('refuses removing a store page', () => {
    const before = goodStore();
    const after = new Map(before);
    after.set(
      'site.json',
      JSON.stringify({
        ...JSON.parse(SITE),
        pages: JSON.parse(SITE).pages.filter((page: { path: string }) => page.path !== '/checkout'),
      }),
    );
    expect(storeGuardRefusal(before, after)?.message).toContain('/checkout');
  });

  it('lets every other change through, and a store being removed as a whole', () => {
    const before = goodStore();
    const restyled = new Map(before);
    restyled.set(
      'src/sections/Hero.tsx',
      before.get('src/sections/Hero.tsx')!.replace('Order a cake', 'Shop now'),
    );
    expect(storeGuardRefusal(before, restyled)).toBeNull();
    const removed = new Map(before);
    removed.delete('app/schema.json');
    removed.set('src/components/Header.tsx', 'export default function Header() { return null; }');
    expect(storeGuardRefusal(before, removed)).toBeNull();
  });
});
