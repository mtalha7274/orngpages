import type { SiteSettings } from '@repo/shared';

/**
 * FOLLOW-THROUGH-PLAN T5.3: what every site on this platform actually collects and who else sees visitors' requests,
 * so a privacy page states facts instead of guessing ("we use cookies for analytics"). Keep it next to the code it
 * describes:
 * - visits and call taps: `analytics/collector.service.ts` (ANALYTICS-SEO-PLAN AS2: daily totals by page, source,
 *   country, device and browser; a visitor hash with a salt that changes daily and is deleted after 48 hours; no IP,
 *   hash or user agent written to the database)
 * - third parties: `site-host/csp.ts` (fonts, images, map and spam-check origins)
 * - the map: `hours-location.tsx` (loads only when the visitor asks)
 * - leads: the lead form, the dashboard and the lead emails
 * - the chat assistant, only on sites that have it (ORNGBOT-PLAN §10): `assistant/` and `packages/assistant-widget`,
 *   with its human check (SECURITY-FIXES-PLAN SF8.1: Cloudflare Turnstile from the widget host when the chat opens)
 * Update this list in the same change as any of those.
 */
export const PLATFORM_FACTS = [
  'Collected through the contact form: what the visitor types in it (name, email, and phone and message when the form asks for them). It goes to the business, which reads it in its dashboard and gets it by email. Nothing else about visitors is stored.',
  'Visits: counted without cookies and without storing anything on the visitor’s device. Each visit is counted with its page, where it came from (the referring site’s name and any campaign tags in the link, never the full address), the country, and the type of device and browser. A visitor is told apart from others for one day by a scrambled code made from their IP address and browser, which changes every day and is never stored; IP addresses are not stored. Taps on the phone number are counted the same way. No visitor profiles.',
  'Hosting and delivery: the site is hosted by the website platform and delivered through Cloudflare.',
  'Fonts load from Google Fonts, so visitors’ browsers contact Google.',
  'Photos from Pexels load from Pexels when the site uses them.',
  'The map (if the site has one) loads from Google Maps only when the visitor clicks to show it.',
  'Spam protection on the contact form may use Cloudflare Turnstile.',
  'No ads, no third-party analytics or tracking scripts, no data sold or shared for marketing.',
].join('\n');

/** ORNGBOT-PLAN OB10.5: added for a site with the chat assistant on (OB0.6: chats are kept 90 days). */
export const ASSISTANT_FACT =
  'Chat assistant: what the visitor types in the chat, and the page they asked from, is sent to an AI service that answers from the business’s own information; the AI providers used keep none of it. The business can read the chats; they are deleted after 90 days. A message left in the chat (name, email, message) goes to the business like the contact form. The chat keeps a random code in the visitor’s browser so the conversation carries on from page to page; no cookies. Answers come from AI and can be wrong. When the chat is opened, Cloudflare Turnstile may check in the background that the visitor is a person; it sets no tracking cookies.';

/** EXTERNAL-BACKEND-PLAN EB7.3: added for a site whose app is on its owner's Supabase. */
export const SUPABASE_FACT =
  'Accounts and what visitors save in the app: kept in the business’s own database and file storage at Supabase, in the region the business chose. The visitor’s browser talks to Supabase directly. Signing in keeps a sign-in token in the visitor’s browser (local storage, no cookies) until they sign out. Sign-in emails go to the visitor’s address and hold only a link or a code. The business can see and delete accounts and data. Anything else the app sends data to (payments, texts, an AI) has to be named by the owner.';

/** Marked like every other missing fact, so the dashboard lists it for the owner to fill in (`placeholders.ts`). */
const PLACEHOLDER = (what: string) => `<span data-placeholder="true">Add ${what}</span>`;

function today(): string {
  return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Owner text as a JSX expression, so a `{` or `<` in a business name can't break the file. */
const text = (value: string) => `{${JSON.stringify(value)}}`;

function contactLine(settings: SiteSettings): string {
  return settings.email
    ? `<a href=${JSON.stringify(`mailto:${settings.email}`)}>${text(settings.email)}</a>`
    : PLACEHOLDER('your email address');
}

/** The privacy page's part about the chat, for a site that has it. */
const ASSISTANT_SECTION = `
        <h2>The chat on this site</h2>
        <p>
          When you use the chat, what you type and the page you asked from are sent to an AI service that answers
          from our own information. The AI providers we use don't keep it. We can read the chats, and they are
          deleted after 90 days. If you leave a message in the chat, we receive your name, email address and message,
          like the contact form. The chat keeps a random code in your browser so the conversation carries on from
          page to page; it uses no cookies. Answers come from AI and can be wrong, so please check anything
          important with us.
        </p>
        <p>
          When you open the chat, Cloudflare Turnstile may check in the background that you're a person, to keep
          automated traffic out. It sets no tracking cookies.
        </p>`;

/** The privacy page's part about accounts, for an app on its owner's Supabase. */
const SUPABASE_SECTION = `
        <h2>Your account and what you save</h2>
        <p>
          If you make an account, we keep your email address and what you save in the app. It's stored in our own
          database at Supabase, and we can see it. Signing in keeps a sign-in token in your browser until you sign
          out. We email you only to sign you in or about your account. Ask us to delete your account and we delete
          what you saved with it.
        </p>`;

/** T5.1: a plain privacy page, from the facts above and the site's own details, as code to adapt. */
function privacyCode(
  settings: SiteSettings,
  { assistant = false, supabase = false }: SiteExtras,
): string {
  const name = text(settings.businessName);
  return `export default function PrivacyPolicy() {
  return (
    <section className="section">
      <div className="container-narrow prose">
        <h1>Privacy policy</h1>
        <p className="muted">Last updated: ${today()}</p>
        <p>
          This page explains what ${name} collects when you use this website, and what we do with it.
        </p>
        <h2>What we collect</h2>
        <p>
          When you send us a message through the contact form, we receive what you type in it: your name, your
          email address, and your phone number and message if you give them. We use them only to reply to you
          and to provide the service you asked about.
        </p>
        <p>
          We count visits to this site without cookies: which pages are viewed, where visits come from (for example a
          search engine or a social site), the country, and the type of device. We don't store your IP address or
          anything else that identifies you, and nothing is stored on your device. This site has no advertising.
        </p>${supabase ? SUPABASE_SECTION : ''}${assistant ? ASSISTANT_SECTION : ''}
        <h2>Services this site uses</h2>
        <ul>
          <li>Our website platform hosts the site, and Cloudflare delivers it.</li>
          <li>Fonts load from Google Fonts.</li>
          <li>Photos may load from Pexels.</li>
          <li>The map loads from Google Maps only if you choose to show it.</li>${supabase ? '\n          <li>Supabase stores accounts and what you save in the app.</li>' : ''}${assistant ? '\n          <li>The chat sends your messages to an AI service to answer them, and may use Cloudflare Turnstile to check you’re a person.</li>' : ''}
        </ul>
        <h2>How long we keep it</h2>
        <p>${PLACEHOLDER('how long you keep enquiries, e.g. "up to 2 years"')}</p>
        <h2>Your rights</h2>
        <p>
          You can ask us to see, correct or delete the details you sent us. Contact us at ${contactLine(settings)}.
        </p>
        <p>${PLACEHOLDER('the law that applies to your business, if you know it')}</p>
      </div>
    </section>
  );
}
`;
}

/** T5.1: plain terms of use, with the facts only the owner knows left as marked placeholders. */
function termsCode(settings: SiteSettings): string {
  const name = text(settings.businessName);
  return `export default function TermsOfUse() {
  return (
    <section className="section">
      <div className="container-narrow prose">
        <h1>Terms of use</h1>
        <p className="muted">Last updated: ${today()}</p>
        <p>By using this website you agree to these terms. If you don't agree, please don't use the site.</p>
        <h2>About us</h2>
        <p>
          This website belongs to ${name}. ${PLACEHOLDER('your registered business name and address, if you have them')}
        </p>
        <h2>Information on this site</h2>
        <p>
          We keep the information here accurate and up to date, but it is general information, not an offer.
          Prices and availability are confirmed when you contact us.
        </p>
        <h2>Our services</h2>
        <p>${PLACEHOLDER('how you take bookings, payments and cancellations')}</p>
        <h2>Content</h2>
        <p>The text, photos and logo on this site belong to ${name} or are used with permission.</p>
        <h2>Contact</h2>
        <p>Questions about these terms: ${contactLine(settings)}.</p>
      </div>
    </section>
  );
}
`;
}

export const LEGAL_PAGE_TYPE = 'legal-page';

/** What this site has beyond every site's own facts. */
interface SiteExtras {
  /** The chat assistant is on (OB10.5). */
  assistant?: boolean;
  /** Its app is on the owner's Supabase (EXTERNAL-BACKEND-PLAN EB7.3). */
  supabase?: boolean;
}

/**
 * `layout_examples` with type `legal-page`: both pages, and the platform facts to state. Without extras the output is
 * what it always was.
 */
export function legalPageExamples(
  settings: SiteSettings,
  extras: SiteExtras = {},
): {
  examples: { variant: string; description: string; code: string }[];
  platformFacts: string;
  rules: string;
} {
  return {
    examples: [
      {
        variant: 'privacy',
        description: 'Privacy policy page (e.g. /privacy), one section file',
        code: privacyCode(settings, extras),
      },
      {
        variant: 'terms',
        description: 'Terms of use page (e.g. /terms), one section file',
        code: termsCode(settings),
      },
    ],
    platformFacts: [
      PLATFORM_FACTS,
      ...(extras.supabase ? [SUPABASE_FACT] : []),
      ...(extras.assistant ? [ASSISTANT_FACT] : []),
    ].join('\n'),
    rules:
      'Use the site’s language and look (keep the theme’s classes). State only the platform facts above and what the owner told you; anything else only the owner knows stays a marked placeholder (data-placeholder, as in the examples). Add each page with add_page (inNav: false) and link both from the footer. In your reply, say these are a starting template, not legal advice.',
  };
}
