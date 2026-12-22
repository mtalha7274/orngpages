// `@orngpages/site-kit`: the only package (besides React) a code site can import (CODE-SITE-PLAN §2).
import {
  matchAppRoute,
  type ServiceIcon,
  type SiteManifest,
  type SocialNetwork,
} from '@repo/shared';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { siWhatsapp } from 'simple-icons';
import { Icon as ServiceIconSvg } from '../primitives/Icon';
import {
  type LeadFieldMode,
  type LeadFieldSpec,
  type LeadFieldType,
  type LeadLabelStyle,
  LeadFormFields,
} from '../primitives/LeadFormFields';
import { SocialIcon as SocialIconSvg } from '../primitives/SocialIcon';
import { KitContext, useKit } from './context';
import { Price } from './data';
import { forwardsSourceStamp } from './jsx-dev-runtime';

export { cn, cva, Slot, type VariantProps } from './ui-helpers';

export {
  type AppCollections,
  type CollectionName,
  Price,
  type PriceProps,
  type QueryOptions,
  type QueryResult,
  type RecordOf,
  useQuery,
  useRecord,
  useRelated,
} from './data';
export {
  useAuth,
  useRecords,
  useMutation,
  useAction,
  useAI,
  type AIInput,
  useUpload,
  useLiveQuery,
  useRouteParams,
  SignIn,
  AccountSettings,
  AppAccess,
  useSignInScreen,
  useSignInShowing,
  AppRequestError,
  type RecordInput,
} from './app-client';
export { Markdown } from './markdown';
export { formatMoney, splitAmount } from './money';
export {
  BookingEmbed,
  type BookingEmbedProps,
  InstagramEmbed,
  type InstagramEmbedProps,
  MapEmbed,
  type MapEmbedProps,
  ReviewsLink,
  type ReviewsLinkProps,
  VideoEmbed,
  type VideoEmbedProps,
} from './embeds';
export {
  AddToCart,
  type AddToCartProps,
  Cart,
  CartButton,
  Checkout,
  OrderStatus,
  ProductOptions,
  type ProductOptionsProps,
  ShopSearch,
  type ShopSearchProps,
} from './store';

/** Where the preview stamps a kit component's usage (EDIT-MODE-PLAN E1.3); forwarded to the root element. */
interface SourceStamp {
  'data-orngpages-src'?: string;
}

/** CLONE-IMPORT-PLAN LF2.1: one field of a lead form. `name` is the answer's key (lowercase, like `event_date`). */
export interface LeadFormField {
  name: string;
  label: string;
  /** Default `text`. `select`, `radio` and `checkboxes` take `options`; `checkbox` is one tick box (its label). */
  type?: LeadFieldType;
  required?: boolean;
  options?: readonly string[];
  placeholder?: string;
  /** `half` sits beside the next half-width field once the form has room. Default `full`. */
  width?: 'full' | 'half';
  /** CLONE-IMPORT-PLAN CN5.3: with `columns`, the column this field stacks in (1 is the left). Default: a message box
   * in the last column, the rest in the first. */
  column?: 1 | 2 | 3;
}

/** A field, or one of the usual four by name. */
export type LeadFormFieldInput = LeadFormField | 'name' | 'email' | 'phone' | 'message';

export interface LeadFormStepInput {
  title?: string;
  fields: readonly LeadFormFieldInput[];
}

export interface LeadFormProps {
  /** Which form this is; leads are grouped by it. Keep the one the site was given. */
  formKey: string;
  submitLabel?: string;
  successMessage?: string;
  phone?: LeadFieldMode;
  message?: Exclude<LeadFieldMode, 'hidden'>;
  /** The message box's label and hint, e.g. an order request form's "Your order" and what to write in it. */
  messageLabel?: string;
  messagePlaceholder?: string;
  consentText?: string;
  /** LF2.1: the form's own fields, in order, instead of name, email, phone and message. */
  fields?: readonly LeadFormFieldInput[];
  /** LF2.2: a long form in steps, with Back and Next; sent as one submission. Use this or `fields`. */
  steps?: readonly LeadFormStepInput[];
  /** CLONE-IMPORT-PLAN CN5.3: where labels show. `placeholder` puts each label inside its empty box and `hidden` shows
   * none; both keep the label for screen readers. Default `above`. */
  labels?: LeadLabelStyle;
  /** CN5.3: fields stack in 2 or 3 columns side by side (one column on a phone); a message box stretches to its
   * column's height. Place fields with their `column`. */
  columns?: 1 | 2 | 3;
  /** CN5.3: classes for the form, each field's wrapper, each input box, the labels and the submit button, so the form
   * matches the site's look (they win over the kit's own). */
  className?: string;
  fieldClassName?: string;
  inputClassName?: string;
  labelClassName?: string;
  buttonClassName?: string;
}

/** LF4.3: an absolute address that isn't ours (`<APP_URL>/api/v1/forms/<projectId>`) is the owner's own: the form
 * posts there as a plain browser form, without the spam traps or the script. */
function isOwnEndpoint(endpoint: string): boolean {
  return /^https?:\/\//i.test(endpoint) && !/\/api\/v1\/forms\/[0-9a-f-]{36}\/?$/i.test(endpoint);
}

/** The shorthands as fields: the same labels and rules as the classic form. */
function toSpec(
  input: LeadFormFieldInput,
  props: Pick<LeadFormProps, 'phone' | 'message' | 'messageLabel' | 'messagePlaceholder'>,
): LeadFieldSpec {
  const phone = props.phone ?? 'optional';
  switch (input) {
    case 'name':
      return { name: 'name', label: 'Name', type: 'text', required: true, width: 'half' };
    case 'email':
      return {
        name: 'email',
        label: 'Email',
        type: 'email',
        required: phone !== 'required',
        width: 'half',
      };
    case 'phone':
      return {
        name: 'phone',
        label: 'Phone',
        type: 'tel',
        required: phone === 'required',
        width: 'full',
      };
    case 'message':
      return {
        name: 'message',
        label: props.messageLabel ?? 'How can we help?',
        type: 'textarea',
        required: (props.message ?? 'required') === 'required',
        placeholder: props.messagePlaceholder,
        width: 'full',
      };
    default:
      return {
        name: input.name,
        label: input.label,
        type: input.type ?? 'text',
        required: input.required ?? false,
        options: input.options,
        placeholder: input.placeholder,
        width: input.width ?? 'full',
        column: input.column,
      };
  }
}

/**
 * CODE-EXPORT-PLAN CE4.3: an exported copy posts to our API (an absolute endpoint) and its static pages have no
 * script, so the page it's on goes in at render: `_return` (base path + page path; the server puts it on the post's
 * allowed origin) and `_base` (for `<base>/thank-you` on a sub-path host). Forms on our own hosts don't get them.
 */
function outsideFormFields(
  formEndpoint: string,
  kit: { path: string; basePath?: string },
): Record<string, string> | undefined {
  if (!/^https?:\/\//.test(formEndpoint) || isOwnEndpoint(formEndpoint)) {
    return undefined;
  }
  const base = (kit.basePath ?? '').replace(/\/+$/, '');
  return { _return: `${base}${kit.path}` || '/', ...(base ? { _base: base } : {}) };
}

/** The protected lead form: posts to the AI's form endpoint, with spam traps. Publishing needs at least one. */
export function LeadForm({
  formKey,
  submitLabel = 'Send message',
  successMessage = "Thanks! We'll be in touch soon.",
  phone = 'optional',
  message = 'required',
  messageLabel,
  messagePlaceholder,
  consentText,
  fields,
  steps,
  labels,
  columns,
  className,
  fieldClassName,
  inputClassName,
  labelClassName,
  buttonClassName,
  'data-orngpages-src': sourceStamp,
}: LeadFormProps & SourceStamp) {
  const kit = useKit();
  const { mode, formEndpoint, turnstileSiteKey } = kit;
  const rules = { phone, message, messageLabel, messagePlaceholder };
  const look = {
    labels,
    columns,
    className,
    fieldClassName,
    inputClassName,
    labelClassName,
    buttonClassName,
  };
  // CN5.3: a styled form without its own fields uses the usual four as fields, so every part takes the look. Without
  // any look the classic markup stays as it was.
  const styled = Object.values(look).some((value) => value !== undefined);
  const own: readonly LeadFormFieldInput[] | undefined =
    fields ??
    (styled && !steps
      ? ['name', 'email', ...(phone === 'hidden' ? [] : (['phone'] as const)), 'message']
      : undefined);
  return (
    <LeadFormFields
      look={look}
      fields={own?.map((field) => toSpec(field, rules))}
      steps={steps?.map((step) => ({
        title: step.title,
        fields: step.fields.map((field) => toSpec(field, rules)),
      }))}
      native={isOwnEndpoint(formEndpoint)}
      hiddenFields={outsideFormFields(formEndpoint, kit)}
      idPrefix={`f-${formKey}`}
      formKey={formKey}
      phone={phone}
      message={message}
      messageLabel={messageLabel}
      messagePlaceholder={messagePlaceholder}
      submitLabel={submitLabel}
      successMessage={successMessage}
      consentText={consentText}
      preview={mode === 'preview'}
      formEndpoint={formEndpoint}
      turnstileSiteKey={turnstileSiteKey}
      sourceStamp={sourceStamp}
    />
  );
}

export function Icon({
  name,
  className,
  'data-orngpages-src': sourceStamp,
}: { name: ServiceIcon; className?: string } & SourceStamp) {
  return <ServiceIconSvg name={name} className={className} sourceStamp={sourceStamp} />;
}

export function SocialIcon({
  network,
  className,
  'data-orngpages-src': sourceStamp,
}: { network: SocialNetwork; className?: string } & SourceStamp) {
  return <SocialIconSvg network={network} className={className} sourceStamp={sourceStamp} />;
}

export interface ContactButtonsProps {
  /** The number to call, as visitors dial it ("+44 7700 900123"). */
  phone?: string;
  /** A WhatsApp number (with country code), or `true` to use `phone`. */
  whatsapp?: string | true;
  callLabel?: string;
  whatsappLabel?: string;
  /** Pinned to the bottom of the screen on phones (one per site, usually in the Layout). */
  floating?: boolean;
  /** A ready message for WhatsApp ("Hi, I'd like a quote"). */
  whatsappMessage?: string;
  className?: string;
}

/**
 * EXPERIENCE-PLAN U8.3: Call and WhatsApp buttons. Many customers never fill a form; a tap on one of these is
 * counted as a lead on the owner's Home.
 */
export function ContactButtons({
  phone,
  whatsapp,
  callLabel = 'Call us',
  whatsappLabel = 'WhatsApp',
  floating = false,
  whatsappMessage,
  className,
  'data-orngpages-src': sourceStamp,
}: ContactButtonsProps & SourceStamp) {
  const waNumber = (whatsapp === true ? phone : whatsapp)?.replaceAll(/\D/g, '');
  if (!phone && !waNumber) {
    return null;
  }
  const classes = ['kit-contact', floating ? 'kit-contact--floating' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} data-orngpages-src={sourceStamp}>
      {phone && (
        <a className="btn kit-contact-call" href={`tel:${phone.replaceAll(/[^\d+]/g, '')}`}>
          <ServiceIconSvg name="phone" />
          {callLabel}
        </a>
      )}
      {waNumber && (
        <a
          className="btn kit-contact-whatsapp"
          href={`https://wa.me/${waNumber}${whatsappMessage ? `?text=${encodeURIComponent(whatsappMessage)}` : ''}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
            className="icon"
            fill="currentColor"
          >
            <path d={siWhatsapp.path} />
          </svg>
          {whatsappLabel}
        </a>
      )}
    </div>
  );
}

export interface NavPage {
  path: string;
  label: string;
  current: boolean;
}

/** The pages listed in `site.json` that belong in the menu, in order. */
export function usePages(): NavPage[] {
  const { manifest, path } = useKit();
  return manifest.pages
    .filter((page) => page.inNav)
    .map((page) => ({
      path: page.path,
      label: page.navLabel ?? page.title,
      current: page.path === path,
    }));
}

/** Site-wide facts: the site name, the current page path and the copyright year. */
export function useSite(): { name: string; path: string; year: number } {
  const { manifest, path, year } = useKit();
  return { name: manifest.name, path, year };
}

/** A link to another page of the site (`/services`) or a section anchor (`/#s-contact`). */
export function Link({
  to,
  children,
  ...rest
}: { to: string; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const { path, basePath } = useKit();
  const current = to === path;
  // CE2.9: under a base path (GitHub Pages), site paths start with it; other links stay as written.
  const base = (basePath ?? '').replace(/\/+$/, '');
  const href = base && to.startsWith('/') && !to.startsWith('//') ? `${base}${to}` : to;
  return (
    <a href={href} aria-current={current ? 'page' : undefined} {...rest}>
      {children}
    </a>
  );
}

/**
 * Runs a site outside the builder: the project's generated `src/App.tsx` wraps `<Layout><Page /></Layout>` in
 * this when it runs with Vite (docs/archive/CODE-VIEW-PLAN.md D4). The builder renders sites its own way.
 */
export function SiteRoot({
  manifest,
  path,
  formEndpoint = '/_forms/contact',
  basePath,
  children,
}: {
  manifest: SiteManifest;
  path: string;
  /** CODE-EXPORT-PLAN CE2.9: the folder the site is served under (Vite's `base`, from `BASE_PATH`), e.g. `/repo/`. */
  basePath?: string;
  /** CODE-EXPORT-PLAN CE4.1: where lead forms post; an exported copy sets it from `VITE_FORM_ENDPOINT`. */
  formEndpoint?: string;
  children: ReactNode;
}) {
  return (
    <KitContext
      value={{
        mode: 'static',
        path,
        manifest,
        year: new Date().getFullYear(),
        formEndpoint,
        basePath,
        // EXTERNAL-BACKEND-PLAN EB3.6: an exported app's own `/bookings/:id` pages.
        params: matchAppRoute(manifest, path)?.params ?? {},
      }}
    >
      {children}
    </KitContext>
  );
}

for (const component of [LeadForm, Icon, SocialIcon, Link, ContactButtons, Price]) {
  forwardsSourceStamp(component);
}
