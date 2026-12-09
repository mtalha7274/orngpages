import type { SiteManifest } from '@repo/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KitContext, type KitContextValue } from './context';
import { Price } from './data';
import { renderSitePage } from './render';
import { formatMoney } from './money';

const manifest = { name: 'Splitter', locale: 'en', pages: [] } as unknown as SiteManifest;
const base: KitContextValue = {
  mode: 'static',
  path: '/',
  manifest,
  year: 2026,
  formEndpoint: '/_forms/contact',
};

const price = (context: Partial<KitContextValue>) =>
  renderToStaticMarkup(
    <KitContext value={{ ...base, ...context }}>
      <Price value={350_000} />
    </KitContext>,
  );

describe("<Price> in the site's currency", () => {
  it("an app without settings shows the business's money, not dollars", () => {
    expect(price({ currency: 'PKR' })).toContain('Rs');
    expect(price({})).toContain('$3,500.00');
  });

  it("the site's currency wins over the data's default", () => {
    const data = { currency: 'USD', collections: {}, relations: {}, slugFields: {} };
    expect(price({ currency: 'PKR', data })).toContain('Rs');
    expect(price({ data: { ...data, currency: 'GBP' } })).toContain('£3,500.00');
  });

  it("a page's own formatMoney(amount) reads the currency it's rendered with", () => {
    const html = renderSitePage(
      {
        Layout: ({ children }) => <>{children}</>,
        pages: { '/': () => <p>{formatMoney(1800)}</p> },
      },
      {
        path: '/',
        manifest: {
          ...manifest,
          pages: [{ path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true }],
        },
        mode: 'static',
        year: 2026,
        currency: 'GBP',
      },
    );
    expect(html).toContain('£18.00');
  });
});
