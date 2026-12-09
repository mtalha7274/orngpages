import { PRODUCT_NAME } from '@repo/shared';
import { FULFILMENT_LABELS, type Fulfilment } from '@repo/shared/app';
import { renderEmailLayout, type RenderedEmail } from './base-layout';

/**
 * DYNAMIC-SITES-PLAN DY3.7: store emails. Buyer emails go out in the business's name from the store sending address
 * (`APP_EMAIL_FROM`); every value from an order (names, items, notes, the owner's own text) is escaped.
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function paragraphs(text: string): string[] {
  return text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((block) => escapeHtml(block).replaceAll('\n', '<br />'));
}

export interface OrderEmailInput {
  businessName: string;
  number: number;
  currency: string;
  lines: { name: string; optionsLabel: string; quantity: number; lineTotal: number }[];
  subtotal: number;
  fee: number;
  tax: number;
  taxMode: 'none' | 'included' | 'added';
  total: number;
  fulfilment: Fulfilment;
  /** The buyer's order page (with its token). */
  orderUrl: string;
  paymentInstructions: string;
  pickupAddress: string;
  /** The owner's optional note for order emails. */
  emailNote: string;
}

export function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

function summary(input: OrderEmailInput): string[] {
  const format = (cents: number) => money(cents, input.currency);
  const lines = input.lines.map(
    (line) =>
      `${line.quantity} × ${escapeHtml(line.name)}${line.optionsLabel ? ` (${escapeHtml(line.optionsLabel)})` : ''}: ${format(line.lineTotal)}`,
  );
  const totals = [
    `Subtotal: ${format(input.subtotal)}`,
    ...(input.fulfilment === 'PICKUP'
      ? []
      : [
          `${FULFILMENT_LABELS[input.fulfilment]}: ${input.fee === 0 ? 'Free' : format(input.fee)}`,
        ]),
    ...(input.taxMode === 'added' ? [`Tax: ${format(input.tax)}`] : []),
    `<strong>Total: ${format(input.total)}</strong>${input.taxMode === 'included' ? ' (includes tax)' : ''}`,
  ];
  return [lines.join('<br />'), totals.join('<br />')];
}

function payAndCollect(input: OrderEmailInput): string[] {
  return [
    ...(input.fulfilment === 'PICKUP' && input.pickupAddress
      ? [`<strong>Pickup</strong><br />${escapeHtml(input.pickupAddress)}`]
      : []),
    ...(input.paymentInstructions
      ? [`<strong>Paying</strong><br />${paragraphs(input.paymentInstructions).join('<br />')}`]
      : []),
    ...paragraphs(input.emailNote),
  ];
}

function footer(businessName: string): string {
  return `Questions? Reply to this email to reach ${escapeHtml(businessName)}. Sent with ${PRODUCT_NAME}.`;
}

/** Q16: custom domains. Nothing is ordered until the buyer confirms on the order page. */
export function orderConfirmTemplate(input: OrderEmailInput): RenderedEmail {
  return renderEmailLayout({
    previewText: `Confirm your order from ${input.businessName}`,
    heading: 'Confirm your order',
    paragraphs: [
      `Thanks for ordering from ${escapeHtml(input.businessName)}. Confirm within 24 hours and we'll send it through. If you didn't place this order, ignore this email and nothing happens.`,
      ...summary(input),
    ],
    cta: { label: 'Confirm my order', url: input.orderUrl },
    footerNote: footer(input.businessName),
    brand: { name: escapeHtml(input.businessName), ours: false },
  });
}

export function orderReceivedTemplate(input: OrderEmailInput): RenderedEmail {
  return renderEmailLayout({
    previewText: `${input.businessName} got your order #${input.number}`,
    heading: `Order #${input.number} received`,
    paragraphs: [
      `Thank you! ${escapeHtml(input.businessName)} has your order and will let you know when it's ready.`,
      ...summary(input),
      ...payAndCollect(input),
    ],
    cta: { label: 'View your order', url: input.orderUrl },
    footerNote: footer(input.businessName),
    brand: { name: escapeHtml(input.businessName), ours: false },
  });
}

const READY_TEXT: Record<Fulfilment, { heading: string; body: string }> = {
  PICKUP: { heading: 'ready for pickup', body: 'Your order is ready to collect.' },
  DELIVERY: { heading: 'out for delivery', body: 'Your order is on its way to you.' },
  SHIPPING: { heading: 'shipped', body: 'Your order has been sent.' },
};

export function orderReadyTemplate(input: OrderEmailInput): RenderedEmail {
  const text = READY_TEXT[input.fulfilment];
  return renderEmailLayout({
    previewText: `Order #${input.number} is ${text.heading}`,
    heading: `Order #${input.number} is ${text.heading}`,
    paragraphs: [text.body, ...summary(input), ...payAndCollect(input)],
    cta: { label: 'View your order', url: input.orderUrl },
    footerNote: footer(input.businessName),
    brand: { name: escapeHtml(input.businessName), ours: false },
  });
}

export function orderCancelledTemplate(
  input: OrderEmailInput & { message: string | null },
): RenderedEmail {
  return renderEmailLayout({
    previewText: `Order #${input.number} was cancelled`,
    heading: `Order #${input.number} was cancelled`,
    paragraphs: [
      `${escapeHtml(input.businessName)} cancelled your order.`,
      ...(input.message ? paragraphs(input.message) : []),
      ...summary(input),
    ],
    cta: { label: 'View your order', url: input.orderUrl },
    footerNote: footer(input.businessName),
    brand: { name: escapeHtml(input.businessName), ours: false },
  });
}

export interface NewOrderEmailInput {
  siteName: string | null;
  number: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  total: string;
  fulfilment: Fulfilment;
  lines: string[];
  note: string | null;
  orderUrl: string;
}

/** The owner's alert, like the new-lead email. */
export function newOrderTemplate(input: NewOrderEmailInput): RenderedEmail {
  const contact = [
    `Email: <a href="mailto:${escapeHtml(input.customerEmail)}">${escapeHtml(input.customerEmail)}</a>`,
    ...(input.customerPhone
      ? [
          `Phone: <a href="tel:${escapeHtml(input.customerPhone)}">${escapeHtml(input.customerPhone)}</a>`,
        ]
      : []),
  ];
  return renderEmailLayout({
    previewText: `${input.customerName} ordered ${input.total} on ${input.siteName ?? 'your project'}.`,
    heading: `New order #${input.number}: ${input.total}`,
    paragraphs: [
      `${escapeHtml(input.customerName)} ordered for ${FULFILMENT_LABELS[input.fulfilment].toLowerCase()}.`,
      input.lines.map(escapeHtml).join('<br />'),
      contact.join('<br />'),
      ...(input.note ? [`<em>"${escapeHtml(input.note)}"</em>`] : []),
    ],
    cta: { label: 'Open the order', url: input.orderUrl },
    footerNote: `Reply to this email to reach ${escapeHtml(input.customerName)} directly.`,
  });
}

/** STORE-RETURN-PLAN SR0.2: the morning email for yesterday's orders past the day's cap of one email per order. */
export function orderSummaryTemplate(input: {
  total: number;
  emailed: number;
  orders: { number: number; name: string; total: string }[];
  ordersUrl: string;
}): RenderedEmail & { subject: string } {
  const shown = input.orders.slice(0, 50);
  const more = input.orders.length - shown.length;
  return {
    subject: `${input.total} orders yesterday`,
    ...renderEmailLayout({
      previewText: `You had ${input.total} orders yesterday.`,
      heading: `${input.total} orders yesterday`,
      paragraphs: [
        `We emailed you the first ${input.emailed} one by one. These came in after them:`,
        [
          ...shown.map(
            (order) =>
              `#${order.number} from ${escapeHtml(order.name)}: ${escapeHtml(order.total)}`,
          ),
          ...(more > 0 ? [`and ${more} more`] : []),
        ].join('<br />'),
      ],
      cta: { label: 'Open your orders', url: input.ordersUrl },
    }),
  };
}
