import type { ComponentType, ReactNode } from 'react';
import { type KitRecord, useKit } from '../context';
import {
  AddToCartView,
  type AddToCartViewProps,
  normalized,
  ShopSearchView,
  type ShopSearchViewProps,
} from './card-views';
import {
  CartButtonView,
  type CartButtonViewProps,
  CartView,
  type CartViewProps,
  CheckoutView,
  type CheckoutViewProps,
  OrderStatusView,
  type OrderStatusViewProps,
  ProductOptionsView,
  type ProductOptionsViewProps,
} from './views';

/**
 * DYNAMIC-SITES-PLAN §6, DY3.2: the store islands as site code uses them. Each renders its view inside a marker the
 * islands bundle finds in the browser (`data-orngpages-island`), with the view's props serialized next to it, so the
 * browser renders the same thing and takes over. Pages without an island never load the bundle.
 */

export const ISLAND_ATTRIBUTE = 'data-orngpages-island';
export const ISLAND_PROPS_ATTRIBUTE = 'data-orngpages-props';

/** Name → view, for the browser bundle. */
export const ISLAND_VIEWS: Record<string, ComponentType<never>> = {
  ProductOptions: ProductOptionsView,
  CartButton: CartButtonView,
  Cart: CartView,
  Checkout: CheckoutView,
  OrderStatus: OrderStatusView,
  AddToCart: AddToCartView,
  ShopSearch: ShopSearchView,
};

function Island<P extends object>({
  name,
  props,
  View,
}: {
  name: string;
  props: P;
  View: ComponentType<P>;
}) {
  // An attribute (escaped by React), not an inline script: the page's CSP allows no inline scripts beyond the runtime.
  return (
    <div {...{ [ISLAND_ATTRIBUTE]: name, [ISLAND_PROPS_ATTRIBUTE]: JSON.stringify(props) }}>
      <View {...props} />
    </div>
  );
}

function useStoreContext() {
  const { data, manifest } = useKit();
  return { currency: data?.currency ?? 'USD', locale: manifest.locale || 'en-US', data };
}

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function optionsOf(value: unknown): { name: string; values: string[] }[] {
  return Array.isArray(value)
    ? value.filter(
        (option): option is { name: string; values: string[] } =>
          typeof option?.name === 'string' && Array.isArray(option.values),
      )
    : [];
}

/** What a product's islands need of it: only the fields they show, so a grid of cards stays small on the page. */
function useProductProps(
  product: KitRecord,
): Omit<ProductOptionsViewProps, 'addLabel' | 'className'> {
  const { currency, locale, data } = useStoreContext();
  const options = optionsOf(product.options);
  const variants = (data?.collections.variants ?? [])
    .filter((variant) => variant.product === product.id)
    .map((variant) => ({
      id: variant.id,
      options:
        variant.options && typeof variant.options === 'object'
          ? (variant.options as Record<string, string>)
          : {},
      price: asNumber(variant.price),
      stock: asNumber(variant.stock),
    }));
  const images = Array.isArray(product.images) ? product.images : [];
  return {
    currency,
    locale,
    product: {
      id: product.id,
      name: typeof product.name === 'string' ? product.name : 'Product',
      price: asNumber(product.price) ?? 0,
      stock: asNumber(product.stock),
      image: typeof images[0] === 'string' ? images[0] : null,
      path: typeof product.slug === 'string' ? `/shop/${product.slug}` : null,
    },
    options,
    variants,
  };
}

export interface ProductOptionsProps {
  /** The product, e.g. `useRecord('products')`. */
  product: KitRecord;
  /** The button's text. */
  addLabel?: string;
  className?: string;
}

/** Option pickers, the chosen variant's price and stock, quantity and Add to cart: `<ProductOptions product={product} />`. */
export function ProductOptions({
  product,
  addLabel = 'Add to cart',
  className,
}: ProductOptionsProps) {
  const props: ProductOptionsViewProps = {
    ...useProductProps(product),
    addLabel,
    className,
  };
  return <Island name="ProductOptions" props={props} View={ProductOptionsView} />;
}

/** The cart button with its count, for the Layout's header: `<CartButton />`. It opens the cart and checkout in a side
 * panel (PLAN-MODE-PLAN PM8); `drawer={false}` links to the `/cart` page instead. */
export function CartButton({
  label = 'Cart',
  className,
  drawer = true,
  shopPath = '/shop',
}: Partial<Pick<CartButtonViewProps, 'label' | 'className' | 'drawer' | 'shopPath'>>) {
  const { currency, locale } = useStoreContext();
  const props: CartButtonViewProps = { label, className, drawer, currency, locale, shopPath };
  return <Island name="CartButton" props={props} View={CartButtonView} />;
}

/** The `/cart` page's body: lines, quantities, subtotal and Checkout. */
export function Cart({
  className,
  shopPath = '/shop',
  checkoutPath = '/checkout',
}: Partial<Pick<CartViewProps, 'className' | 'shopPath' | 'checkoutPath'>>) {
  const { currency, locale } = useStoreContext();
  const props: CartViewProps = { currency, locale, shopPath, checkoutPath, className };
  return <Island name="Cart" props={props} View={CartView} />;
}

/** The `/checkout` page's body: the buyer's details, pickup, delivery or shipping, totals and Place order. */
export function Checkout({
  className,
  cartPath = '/cart',
  shopPath = '/shop',
}: Partial<Pick<CheckoutViewProps, 'className' | 'cartPath' | 'shopPath'>>) {
  const { currency, locale } = useStoreContext();
  const props: CheckoutViewProps = { currency, locale, cartPath, shopPath, className };
  return <Island name="Checkout" props={props} View={CheckoutView} />;
}

/** The `/order` page's body: the buyer's order from the link in their email (status, lines, how to pay). */
export function OrderStatus({ className }: Partial<Pick<OrderStatusViewProps, 'className'>>) {
  const { locale } = useStoreContext();
  return <Island name="OrderStatus" props={{ locale, className }} View={OrderStatusView} />;
}

/** Any record with an id: a typed record (`RecordOf<'products'>`, an interface) as well as a `KitRecord`. */
type AnyRecord = { id: string };

export interface AddToCartProps {
  /** The product, e.g. one of `useQuery('products')`. */
  product: AnyRecord;
  /** The button's text. */
  label?: string;
  /** Extra classes on the button itself. It's already styled from the theme; place it with a wrapping element. */
  className?: string;
}

/**
 * BUILDER-ENHANCEMENTS EN1: Add to cart on a product card: `<AddToCart product={product} />`, outside the card's link.
 * One tap adds a product without options; one with options opens a small picker in the card (options, then Add).
 */
export function AddToCart({ product, label = 'Add to cart', className }: AddToCartProps) {
  const props: AddToCartViewProps = {
    ...useProductProps(product),
    label,
    className,
  };
  return <Island name="AddToCart" props={props} View={AddToCartView} />;
}

const NO_RECORDS: readonly AnyRecord[] = [];

/** The search text kept per product: enough of the description to find it by, not the whole of it. */
const SEARCH_TEXT_CHARS = 240;

export interface ShopSearchProps {
  /** The shop's products, e.g. `useQuery('products')`. */
  products: readonly AnyRecord[];
  /** The categories, e.g. `useQuery('categories')`: their links filter the grid. */
  categories?: readonly AnyRecord[];
  /** The product grid (the cards, grouped by category or not). Every product stays in the page's HTML. */
  children: ReactNode;
  placeholder?: string;
  /** The first category link, which shows everything. */
  allLabel?: string;
  className?: string;
}

/**
 * BUILDER-ENHANCEMENTS EN2: search and category links over the shop's grid: `<ShopSearch products={products}
 * categories={categories}>{grid}</ShopSearch>`. The grid is prerendered as usual (every product in the HTML); in the
 * browser the island hides the cards that don't match the buyer's words (name and description) or category.
 */
export function ShopSearch({
  products,
  categories = NO_RECORDS,
  children,
  placeholder = 'Search products',
  allLabel = 'All',
  className,
}: ShopSearchProps) {
  const { path } = useKit();
  const productRecords = products as readonly KitRecord[];
  const categoryRecords = categories as readonly KitRecord[];
  const categoryNames = new Map(
    categoryRecords.map((category) => [
      category.id,
      typeof category.name === 'string' ? category.name : '',
    ]),
  );
  const props: ShopSearchViewProps = {
    products: productRecords.map((product) => {
      const category = typeof product.category === 'string' ? product.category : null;
      const description =
        typeof product.description === 'string'
          ? product.description.replaceAll(/[#*_`>[\]()!]+/g, ' ').slice(0, SEARCH_TEXT_CHARS)
          : '';
      return {
        id: product.id,
        path: typeof product.slug === 'string' ? `/shop/${product.slug}` : null,
        text: normalized(
          [product.name, description, category ? categoryNames.get(category) : '']
            .filter((part) => typeof part === 'string' && part)
            .join(' ')
            .replaceAll(/\s+/g, ' '),
        ),
        category,
      };
    }),
    categories: categoryRecords.flatMap((category) =>
      typeof category.name === 'string'
        ? [
            {
              id: category.id,
              slug: typeof category.slug === 'string' ? category.slug : category.id,
              name: category.name,
            },
          ]
        : [],
    ),
    placeholder,
    allLabel,
    shopPath: path,
  };
  return (
    <div className={['shop-search', className].filter(Boolean).join(' ')} data-orngpages-shop="">
      <Island name="ShopSearch" props={props} View={ShopSearchView} />
      <div className="shop-results" data-orngpages-shop-results="">
        {children}
      </div>
    </div>
  );
}
