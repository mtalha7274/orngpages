import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddToCartView, ShopSearchView } from './card-views';
import { addToCart, readCart } from './cart';
import { CartButtonView, CheckoutView, ProductOptionsView } from './views';

const product = {
  currency: 'PKR',
  locale: 'en',
  product: {
    id: 'p1',
    name: 'Chocolate cake',
    price: 350_000,
    stock: null,
    image: null,
    path: '/shop/chocolate-cake',
  },
  options: [],
  variants: [],
  addLabel: 'Add to cart',
};

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('"View cart" always gets the buyer to their cart (PROTOTYPE-QUALITY-PLAN PQ1.3)', () => {
  it('goes to the cart page when the header has no cart button', () => {
    render(<ProductOptionsView {...product} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    const link = screen.getByRole('link', { name: 'View cart' });
    // Not cancelled: the browser follows the link to /cart (the Lahore Bakery's link did nothing).
    expect(fireEvent.click(link)).toBe(true);
    expect(link.getAttribute('href')).toBe('/cart');
  });

  it("opens the cart button's side panel when there is one", () => {
    render(
      <>
        <CartButtonView label="Cart" currency="PKR" locale="en" />
        <ProductOptionsView {...product} />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(fireEvent.click(screen.getByRole('link', { name: 'View cart' }))).toBe(false);
  });
});

describe('a paused checkout takes an order request (STORE-RETURN-PLAN SR4.1)', () => {
  it("sends the cart through the site's order form instead of a dead end", async () => {
    addToCart({
      productId: 'p1',
      variantId: null,
      quantity: 2,
      name: 'Chocolate cake',
      optionsLabel: '',
      unitPrice: 350_000,
      image: null,
      path: '/shop/chocolate-cake',
    });
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/_forms/contact')) {
          sent.push(JSON.parse(init?.body as string) as Record<string, unknown>);
          return Promise.resolve(Response.json({ ok: true }));
        }
        if (url.includes('/quote')) {
          return Promise.resolve(
            Response.json({ ok: true, lines: [], subtotal: 700_000, total: 700_000 }),
          );
        }
        return Promise.resolve(
          Response.json({
            open: false,
            currency: 'PKR',
            fulfilments: ['PICKUP'],
            pickup: null,
            delivery: null,
            shipping: null,
            taxMode: 'none',
            taxRate: 0,
            payments: [],
            testMode: false,
            turnstileSiteKey: null,
            requestForm: { formKey: 'order', phone: 'optional' },
          }),
        );
      }),
    );
    render(<CheckoutView currency="PKR" locale="en" cartPath="/cart" shopPath="/shop" />);
    // The checkout shows first; the request form replaces it once the store says ordering is paused.
    const send = await screen.findByRole('button', { name: 'Send order request' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ayesha' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ayesha@example.com' } });
    fireEvent.click(send);
    expect(await screen.findByText('Your order request is sent.')).toBeTruthy();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      formKey: 'order',
      name: 'Ayesha',
      email: 'ayesha@example.com',
    });
    expect(sent[0]!.message).toContain('2 x Chocolate cake');
  });
});

describe('the shop grid (BUILDER-ENHANCEMENTS EN1, EN2)', () => {
  it('adds from a card in one tap, or through its options picker', () => {
    const { unmount } = render(<AddToCartView {...product} label="Add to cart" />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(readCart()).toMatchObject([{ productId: 'p1', quantity: 1, variantId: null }]);
    localStorage.clear();
    unmount();
    render(
      <AddToCartView
        {...product}
        product={{ ...product.product, id: 'p2' }}
        label="Add to cart"
        options={[{ name: 'Size', values: ['Small', 'Large'] }]}
        variants={[
          { id: 'v1', options: { Size: 'Small' }, price: null, stock: 0 },
          { id: 'v2', options: { Size: 'Large' }, price: 500_000, stock: 3 },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    // Opens on what's in stock; Small is sold out.
    expect(screen.getByRole('button', { name: 'Large' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Add/ }));
    expect(readCart()).toMatchObject([{ productId: 'p2', variantId: 'v2', unitPrice: 500_000 }]);
  });

  it('hides the cards and groups that do not match, and says when nothing does', () => {
    render(
      <div data-orngpages-shop="">
        <ShopSearchView
          products={[
            { id: 'a', path: '/shop/rose-cake', text: 'rose cake cakes', category: 'c1' },
            { id: 'b', path: '/shop/lemon-tart', text: 'lemon tart tarts', category: 'c2' },
            { id: 'c', path: '/shop/plum-tart', text: 'plum tart tarts', category: 'c2' },
          ]}
          categories={[
            { id: 'c1', slug: 'cakes', name: 'Cakes' },
            { id: 'c2', slug: 'tarts', name: 'Tarts' },
          ]}
          placeholder="Search products"
          allLabel="All"
          shopPath="/shop"
        />
        <div data-orngpages-shop-results="">
          <div data-testid="cakes">
            <h2>Cakes</h2>
            <div>
              <div data-testid="a">
                <a href="/shop/rose-cake">Rose cake</a>
              </div>
            </div>
          </div>
          <div data-testid="tarts">
            <h2>Tarts</h2>
            <div>
              <div data-testid="b">
                <a href="/shop/lemon-tart">
                  <img alt="Lemon tart" />
                </a>
                <a href="/shop/lemon-tart">Lemon tart</a>
              </div>
              <div data-testid="c">
                <a href="/shop/plum-tart">Plum tart</a>
              </div>
            </div>
          </div>
        </div>
      </div>,
    );
    const search = screen.getByRole('searchbox', { name: 'Search products' });
    fireEvent.change(search, { target: { value: 'LEMON' } });
    expect(screen.getByTestId('b').hidden).toBe(false);
    expect(screen.getByTestId('c').hidden).toBe(true);
    expect(screen.getByTestId('cakes').hidden).toBe(true);
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('link', { name: 'Cakes' }));
    expect(screen.getByTestId('cakes').hidden).toBe(false);
    expect(screen.getByTestId('tarts').hidden).toBe(true);
    fireEvent.change(search, { target: { value: 'tart' } });
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all products' }));
    expect(screen.getByTestId('tarts').hidden).toBe(false);
    expect(screen.getByTestId('a').hidden).toBe(false);
  });
});
