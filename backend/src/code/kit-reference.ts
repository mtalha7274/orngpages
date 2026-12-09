import { SERVICE_ICONS, SOCIAL_NETWORKS } from '@repo/shared';

/**
 * FOLLOW-THROUGH-PLAN T4.1: what `@orngpages/site-kit` exports and how each is used, for the system prompt. The
 * prompt used to list the names only, and models guessed the props (`<Link href>`, `<LeadForm heading>`, a missing
 * `formKey`), failing the build gate three times in one first build. Every `usage` line is type-checked against
 * the real kit in `kit-reference.test.ts`, so a kit change that breaks one fails CI.
 */
export interface KitEntry {
  name: string;
  usage: string;
  note: string;
}

export const KIT_REFERENCE: readonly KitEntry[] = [
  {
    name: 'LeadForm',
    usage:
      '<LeadForm formKey="contact" submitLabel="Get a free quote" phone="optional" message="required" />',
    note: 'The form fields and button only: put its heading and text outside it. `formKey` is required (keep the one the site already uses). Optional: `submitLabel`, `successMessage`, `phone` and `message` ("required" | "optional"; `phone` may be "hidden"), `consentText`. Give it the fields the business needs (a quote, a booking, an application) with `fields`, in order: "name", "email", "phone", "message" or `{ name, label, type?, required?, options?, width?: "half" }`; types text, email, tel, textarea, number, date, time, url, select, radio, checkbox, checkboxes (the last four take `options`). A long form: `steps={[{ title, fields }]}`. Every answer reaches Leads. To match a design: `labels="placeholder"` (inside the boxes) or "hidden"; `columns={2}` (a field\'s `column`; the message box goes last, full height); classes `className`, `fieldClassName`, `inputClassName`, `labelClassName`, `buttonClassName`, e.g. `labels="placeholder" columns={2} inputClassName="bg-white border-0" buttonClassName="mx-auto w-auto uppercase"`.',
  },
  {
    name: 'ContactButtons',
    usage: '<ContactButtons phone="+44 7700 900123" whatsapp floating />',
    note: 'Call and WhatsApp buttons. `whatsapp` is a number or `true` (use `phone`); `floating` pins them on phones (once, in the Layout). Optional: `callLabel`, `whatsappLabel`, `whatsappMessage`, `className`.',
  },
  {
    name: 'Link',
    usage: '<Link to="/services" className="btn">Our services</Link>',
    note: 'Takes `to`, never `href`: a page path, a section anchor ("/#s-contact") or a full URL. Other <a> attributes are fine.',
  },
  {
    name: 'Icon',
    usage: '<Icon name="sparkles" className="icon" />',
    note: `\`name\` is one of: ${SERVICE_ICONS.join(', ')}. For any other icon, import it from lucide-react.`,
  },
  {
    name: 'SocialIcon',
    usage: '<SocialIcon network="instagram" />',
    note: `\`network\` is one of: ${SOCIAL_NETWORKS.join(', ')}.`,
  },
  // BUILDER-ENHANCEMENTS EN8: the only way to embed (site code can't write iframes or scripts).
  {
    name: 'MapEmbed',
    usage: '<MapEmbed query="12 High St, Leeds" />',
    note: 'A Google map of an address or place (or `url`: a Google Maps link).',
  },
  {
    name: 'VideoEmbed',
    usage: '<VideoEmbed url="https://youtu.be/dQw4w9WgXcQ" />',
    note: 'A YouTube or Vimeo video. Embeds take only links the owner gave, never made-up ones.',
  },
  {
    name: 'BookingEmbed',
    usage: '<BookingEmbed url="https://calendly.com/name/30min" />',
    note: 'A Calendly or Cal.com booking calendar.',
  },
  {
    name: 'InstagramEmbed',
    usage: '<InstagramEmbed url="https://www.instagram.com/p/C1a2B3c4D5e/" />',
    note: 'One Instagram post.',
  },
  {
    name: 'ReviewsLink',
    usage: '<ReviewsLink url="https://g.page/r/name/review" />',
    note: 'A link card to Google, Trustpilot, Yelp, Tripadvisor or Facebook reviews (or `query`: name and town).',
  },
  {
    name: 'usePages',
    usage: 'const pages = usePages();',
    note: 'The menu pages in order: `{ path, label, current }[]`.',
  },
  {
    name: 'useSite',
    usage: 'const { name, path, year } = useSite();',
    note: 'The site name, the current page path and the year (for the footer).',
  },
];

/** The reference as the prompt shows it: one usage line and one note per export. */
export function kitReferenceText(): string {
  return KIT_REFERENCE.map((entry) => `- \`${entry.usage}\`: ${entry.note}`).join('\n');
}

/** T4.2: the reference lines for the kit components a build error mentions, to add to the error's hint. */
export function kitUsageHints(diagnostics: string): string[] {
  return KIT_REFERENCE.filter((entry) =>
    new RegExp(`\\b${entry.name}(?:Props)?\\b`).test(diagnostics),
  ).map((entry) => `${entry.name}: \`${entry.usage}\`. ${entry.note}`);
}
