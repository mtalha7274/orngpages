import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { AppSchemaSchema, relationsOf, slugFieldsOf } from '@repo/shared/app';
import { beforeAll, describe, expect, it } from 'vitest';
import { SiteBuildService } from '../../code/build/site-build.service';
import { applyEdit } from '../../code/code-store.service';
import { sectionsToCode } from '../../code/convert/sections-to-code';
import { renderCodeSite } from '../../code/publish/render-code-site';
import { syncScaffold } from '../../code/scaffold';
import { rankedFiles } from '../../code/ranked-files';
import { buildUsageIndex, findUsages } from '../../code/usage-index';
import { composeSite, recipeFor, seedOf, STORE_HOME_LOOKS } from '../../code/blocks';
import { DESIGN_PACKS, renderPack } from '../../code/packs';
import { appDoc } from '../app-doc.service';
import { cartButtonInHeaderActions, PRODUCT_FILE, storeRecipeEdits } from './store-recipe';

const builder = new SiteBuildService();
let files: Map<string, string>;

/** DY2.1–DY2.2: the store recipe on a real site, built by the gate and published with real records. */
describe('store recipe (DY2.1, DY2.2)', () => {
  beforeAll(async () => {
    files = new Map(
      Object.entries(
        await sectionsToCode(
          {
            theme: THEME_PRESETS[0]!.theme,
            siteSettings: FIXTURE_SETTINGS,
            seo: {},
            sections: DEMO_PAGE_SECTIONS,
            assets: FIXTURE_ASSETS,
          },
          2026,
        ),
      ),
    );
    syncScaffold(files);
    const { edits } = await storeRecipeEdits(files);
    for (const edit of edits) {
      applyEdit(files, edit);
    }
    syncScaffold(files);
  }, 60_000);

  it('passes the build gate (bundle, types, access tests, sample render)', async () => {
    const build = await builder.build(files);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
    const pages = build.manifest!.pages;
    expect(pages.map((page) => page.path)).toEqual(
      expect.arrayContaining(['/shop', '/cart', '/checkout', '/order']),
    );
    // DY3.1: the ordering pages stay out of the menu; the cart button is in the header.
    expect(
      pages
        .filter((page) => ['/cart', '/checkout', '/order'].includes(page.path))
        .every((page) => !page.inNav),
    ).toBe(true);
    expect([...files.values()].some((source) => source.includes('<CartButton'))).toBe(true);
    expect(files.get(PRODUCT_FILE)).toContain('<ProductOptions product={product} />');
    expect(build.accessReport).toBe(
      'Anyone can see: Categories, Products (when active == true) and Variants (when active == true). Only you can see: cost (only you see it) of products.',
    );
    // A second time refuses: the store is already there.
    await expect(storeRecipeEdits(files)).rejects.toThrow(
      /already has a store with a cart and checkout/,
    );
  }, 60_000);

  it('publishes a page per product with Product data and sitemap entries', async () => {
    const schema = AppSchemaSchema.parse(JSON.parse(files.get('app/schema.json')!));
    const ring = {
      id: '00000000-0000-7000-8000-0000000000a1',
      name: 'Silver ring',
      slug: 'silver-ring',
      price: 1200,
      compareAtPrice: 1500,
      description: 'Hand made. **Sterling** silver.\n\n- Size 6\n- Size 7',
      images: ['https://images.pexels.com/photos/1/ring.jpeg'],
      category: '00000000-0000-7000-8000-0000000000c1',
      stock: 0,
      active: true,
    };
    const result = await renderCodeSite(builder, {
      files,
      siteUrl: 'https://shop.example.test',
      publishedAt: new Date('2026-10-14T00:00:00Z'),
      formEndpoint: '/_forms/contact',
      siteSettings: FIXTURE_SETTINGS,
      assets: FIXTURE_ASSETS,
      app: {
        data: {
          currency: 'USD',
          collections: {
            categories: [
              { id: '00000000-0000-7000-8000-0000000000c1', name: 'Rings', slug: 'rings' },
            ],
            products: [ring],
          },
          relations: relationsOf(schema),
          slugFields: slugFieldsOf(schema),
        },
        recordPages: {
          '/shop/silver-ring': { pattern: '/shop/:slug', collection: 'products', record: ring },
        },
      },
    });
    const page = result.files.find((file) => file.path === 'shop/silver-ring/index.html')!.body;
    expect(page).toContain('<title>Silver ring | ');
    expect(page).toContain('$12.00');
    expect(page).toContain('<s class="price-was">$15.00</s>');
    expect(page).toContain('<strong>Sterling</strong>');
    expect(page).toContain('<li>Size 6</li>');
    expect(page).toContain('Sold out');
    expect(page).toContain('"@type":"Product"');
    expect(page).toContain('https://schema.org/OutOfStock');
    expect(page).toContain('>Rings</p>');
    const shop = result.files.find((file) => file.path === 'shop/index.html')!.body;
    expect(shop).toContain('href="/shop/silver-ring"');
    expect(result.files.find((file) => file.path === 'sitemap.xml')!.body).toContain(
      'https://shop.example.test/shop/silver-ring',
    );
  }, 60_000);

  // BUILD-REVIEW J2: a field the type lacks runs (it shows nothing), so it no longer refuses the build. It's a warning
  // the finish pass fixes; a model's write in this same save renames or adds it (save-gate.test.ts).
  it('warns on a misspelt or hidden field without refusing the build', async () => {
    const original = files.get(PRODUCT_FILE)!;
    for (const [field, message] of [
      ['prise', "Property 'prise' does not exist"],
      ['cost', "Property 'cost' does not exist"],
    ] as const) {
      const broken = new Map(files);
      broken.set(
        PRODUCT_FILE,
        original.replace('<h1>{product.name}</h1>', `<h1>{product.${field}}</h1>`),
      );
      // eslint-disable-next-line no-await-in-loop -- two builds, one after the other
      const build = await builder.build(broken);
      expect(build.ok).toBe(true);
      expect(build.warnings.map((warning) => warning.message).join('\n')).toContain(message);
    }
  }, 60_000);

  it('indexes who uses each collection, and describes the backend in APP.md (DY2.7, DY2.9)', () => {
    const usage = buildUsageIndex(files);
    // PQ5.3: the home page's featured products and categories read them too.
    expect(findUsages(usage, { collection: 'products' })).toEqual([
      'src/components/ProductCard.tsx',
      'src/pages/Product.tsx',
      'src/pages/Shop.tsx',
      'src/sections/Categories.tsx',
      'src/sections/FeaturedProducts.tsx',
    ]);
    expect(findUsages(usage, { component: 'Price' })).toEqual([
      'src/components/ProductCard.tsx',
      'src/pages/Product.tsx',
    ]);
    expect(usage['src/components/ProductCard.tsx']!.importedBy).toEqual([
      'src/pages/Shop.tsx',
      'src/sections/FeaturedProducts.tsx',
    ]);

    const schema = AppSchemaSchema.parse(JSON.parse(files.get('app/schema.json')!));
    const doc = appDoc(
      schema,
      { version: 1, currency: 'USD', timezone: 'America/New_York' },
      new Map([['products', 12]]),
      files,
    );
    expect(doc).toContain('### Products (`products`): 12 records');
    expect(doc).toContain(
      'Used by: src/components/ProductCard.tsx, src/pages/Product.tsx, src/pages/Shop.tsx, src/sections/Categories.tsx, src/sections/FeaturedProducts.tsx.',
    );
    expect(doc).toContain(
      '| cost | money | private: never on pages; whole cents; "Cost (only you see it)" |',
    );
    expect(doc).toContain('Who can see them: anyone, when active == true.');
    expect(doc).not.toMatch(/\u2014/);

    const ranked = rankedFiles({
      usage,
      pointedAt: [],
      message: 'make the product card show the price bigger',
      recent: [],
      collections: ['products', 'categories'],
    });
    expect(ranked[0]).toContain('src/components/ProductCard.tsx');
  });
});

/** BUILDER-QUALITY-PLAN BQ4.10: on a design pack the cart goes into the header's actions, beside the phone menu. Dropped
 * after the `</nav>` of Swiss minimal's 12-column header, it pushed the menu button onto a second row. */
describe('store recipe on a design pack (BQ4.10)', () => {
  let starter: Map<string, string>;

  beforeAll(async () => {
    starter = new Map(
      Object.entries(
        await sectionsToCode(
          {
            theme: THEME_PRESETS[0]!.theme,
            siteSettings: FIXTURE_SETTINGS,
            seo: {},
            sections: DEMO_PAGE_SECTIONS,
            assets: FIXTURE_ASSETS,
          },
          2026,
        ),
      ),
    );
    syncScaffold(starter);
  }, 60_000);

  // As RunDesignPack applies a look: the starter's sections (its Navbar too) go, the store's home page composed from
  // blocks (PQ5) comes in.
  const withPack = (id: string, seed = seedOf(id)) => {
    const site = new Map([...starter].filter(([path]) => !path.startsWith('src/sections/')));
    const pack = DESIGN_PACKS.find((candidate) => candidate.id === id)!;
    for (const [path, content] of renderPack(pack, {
      type: 'Gaming PC parts',
      photos: [],
      files: Object.fromEntries(composeSite(pack, recipeFor('', true), seed).files),
    })) {
      site.set(path, content);
    }
    return site;
  };

  it.each(DESIGN_PACKS.filter((pack) => pack.kind === 'website').map((pack) => pack.id))(
    '%s: the cart goes first in the header actions',
    async (id) => {
      const { edits } = await storeRecipeEdits(withPack(id));
      const layout = edits.find((edit) => edit.kind === 'write' && edit.path === 'src/Layout.tsx');
      expect(layout?.kind === 'write' && layout.content).toMatch(
        /<div\s+data-header-actions[^>]*>\s*<CartButton \/>/,
      );
    },
  );

  it('builds a Swiss minimal store through the gate', async () => {
    const site = withPack('swiss-minimal');
    for (const edit of (await storeRecipeEdits(site)).edits) {
      applyEdit(site, edit);
    }
    syncScaffold(site);
    const build = await builder.build(site);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
  }, 60_000);

  it.each(DESIGN_PACKS.filter((pack) => pack.kind === 'website').map((pack) => pack.id))(
    "EN15.D2: %s, a new store's home page is the shop itself, on the Tailwind shop",
    async (id) => {
      const site = withPack(id);
      for (const edit of (await storeRecipeEdits(site)).edits) {
        applyEdit(site, edit);
      }
      const home = site.get('src/pages/Home.tsx')!;
      expect(home).toContain("import Shop from './Shop'");
      // K3.8: under one of three intros (the site's name and its categories).
      expect(home).toContain('<Shop embedded />');
      expect(home).toContain('data-section-id="store-intro"');
      expect(home).not.toMatch(/Hero|Contact|LeadForm/);
      expect(site.get('src/pages/Shop.tsx')).toContain('grid-cols-2');
      expect(site.get('src/components/ProductCard.tsx')).toContain(
        'href={`/shop/${product.slug}`}',
      );
      syncScaffold(site);
      const build = await builder.build(site);
      expect(build.diagnostics).toEqual([]);
      expect(build.ok).toBe(true);
    },
    60_000,
  );

  it.each(Object.keys(STORE_HOME_LOOKS))(
    "K3.8: the store home page's %s intro builds over the shop",
    async (look) => {
      const site = withPack('crisp-retail');
      for (const edit of (await storeRecipeEdits(site)).edits) {
        applyEdit(site, edit);
      }
      site.set('src/pages/Home.tsx', STORE_HOME_LOOKS[look as keyof typeof STORE_HOME_LOOKS]);
      syncScaffold(site);
      const build = await builder.build(site);
      expect(build.diagnostics).toEqual([]);
      expect(build.ok).toBe(true);
    },
    60_000,
  );

  it('skips quoted ">" and expressions when finding the end of the tag', () => {
    expect(
      cartButtonInHeaderActions(
        '<div data-header-actions className="[&>svg]:size-4" onClick={() => a > b}><Menu /></div>',
      ),
    ).toBe(
      '<div data-header-actions className="[&>svg]:size-4" onClick={() => a > b}>\n<CartButton /><Menu /></div>',
    );
    expect(cartButtonInHeaderActions('<nav><a /></nav>')).toBeNull();
  });
});
