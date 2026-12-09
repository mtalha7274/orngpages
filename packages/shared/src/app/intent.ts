import { z } from 'zod';
import { STORE_BUILD_STEPS, STORE_FILL_STEP } from './store';

/**
 * APP-INTENT-PLAN AD1–AD3: what an owner's idea needs beyond a brochure site ("people can order online" is a store),
 * found by the intake model (AD1) with a phrase scan as a backstop (AD2), then decided in code (AD3): set it up, offer
 * it, or say plainly why not. Never the model's raw guess.
 */

/** Features owners ask for. Only `BUILT_SITE_FEATURES` can be set up; the rest get an honest line (AD5). */
export const SITE_FEATURES = [
  'store',
  'bookings',
  'members',
  'digital_downloads',
  'subscriptions',
  'tickets',
  'donations',
  'marketplace',
  'auctions',
] as const;
export type SiteFeature = (typeof SITE_FEATURES)[number];

/** STORE-REMOVAL-PLAN SX1 (2026-12-06): none. The built-in store is retired; a store request gets product pages with an
 * order request form (`order_form`), orders arriving in Leads. */
export const BUILT_SITE_FEATURES: readonly SiteFeature[] = [];

/** `explicit`: the owner said it (sell online, cart, checkout, people can order). `implied`: a hint (a "shop" with
 * products but no selling verb, "maybe sell online later"). Categories with a quote, not a 0–1 score. */
export const FEATURE_STRENGTHS = ['explicit', 'implied'] as const;
export type FeatureStrength = (typeof FEATURE_STRENGTHS)[number];

export const FeatureIntentSchema = z.object({
  feature: z.enum(SITE_FEATURES),
  strength: z.enum(FEATURE_STRENGTHS),
  /** The owner's own words that show it. */
  evidence: z.string().trim().min(1).max(200),
  /** STORE-RETURN-PLAN section 4, rule 4: the owner wants orders as requests they confirm ("an order request form",
   * "orders come to my inbox"), not a shop. */
  requestsOnly: z.boolean().optional(),
});
export type FeatureIntent = z.infer<typeof FeatureIntentSchema>;

/** For prompts and the owner: "an online store", "online bookings". */
export const FEATURE_LABELS: Record<SiteFeature, string> = {
  store: 'an online store',
  bookings: 'online bookings',
  members: 'member accounts',
  digital_downloads: 'digital downloads',
  subscriptions: 'subscriptions',
  tickets: 'ticket sales',
  donations: 'online donations',
  marketplace: 'a marketplace for other sellers',
  auctions: 'auctions',
};

/** What a site gets instead of a feature that isn't built yet (AD5). */
const FEATURE_FALLBACKS: Record<SiteFeature, string> = {
  store: 'a page listing what you sell, with a way to get in touch to order',
  bookings: 'a way for customers to get in touch to book',
  members: 'a public site everyone can see',
  digital_downloads: 'a page describing them, with a way to get in touch to buy',
  subscriptions: 'a page describing the plans, with a way to get in touch to sign up',
  tickets: 'an events page with a way to get in touch for tickets',
  donations: 'a page explaining how to support you',
  marketplace: 'a site for your own products',
  auctions: 'a page listing the items, with a way to get in touch',
};

// --- AD2: the deterministic backstop -----------------------------------------------------------------------------

const SELL_VERB = '(?:sell|sells|selling|sold|buy|buying|purchase|order|ordering)';
/** Shops that are places, not online stores: "coffee shop", "hardware store in Leeds". */
const PLACE_SHOP_RE =
  /\b(?:coffee|barber|barbers|repair|tattoo|print|body|pawn|thrift|charity|flower|florist|bike|auto|car|hardware|grocery|convenience|corner|book|music|pet|vape|liquor|furniture|department|antique|sweet|cake|bakery|donut|juice|tea|ice cream|nail|hair|beauty|phone|computer repair|tyre|tire)\s+(?:shop|store)s?\b/i;
const STORE_EXPLICIT: RegExp[] = [
  /\bsell(?:s|ing)?\b(?:\s+[\w'&-]+){0,5}?\s+online\b/i,
  /\bonline\s+(?:store|shop|ordering|orders?|sales|checkout|payments?|boutique)\b/i,
  /\be-?commerce\b/i,
  /\b(?:customers|people|buyers|clients|visitors|users|they|folks)\s+(?:can|could|should be able to|to)\s+(?:order|buy|purchase|shop|pay)\b/i,
  /\b(?:add to|shopping)\s+(?:cart|basket|bag)\b|\bcart\b|\bcheckout\b/i,
  /\b(?:take|accept|collect)\s+(?:card\s+|online\s+)?payments?\b/i,
  /\b(?:order|buy|purchase)(?:s|ing)?\s+(?:[\w'-]+\s+){0,3}?online\b/i,
  /\bable to (?:order|buy|purchase|pay)\b/i,
  /\bpre-?orders?\b/i,
  /\b(?:click and collect|order for (?:pickup|delivery|collection))\b/i,
];
/** "store/shop" and a selling verb in the same sentence: "a store for selling computer components". */
const STORE_SELLING_RE = new RegExp(
  `\\b(?:store|shop|webshop)\\b[^.!?\\n]{0,60}\\b${SELL_VERB}\\b|\\b${SELL_VERB}\\b[^.!?\\n]{0,60}\\b(?:store|shop|webshop)\\b`,
  'i',
);
/** A store or shop the owner wants made ("create a store", "set up my shop"), not one they own. */
const STORE_WANTED_RE =
  /\b(?:create|build|make|set up|setup|start|open|launch|want|need|add)\s+(?:me\s+)?(?:an?\s+|my\s+|our\s+|the\s+)?(?:own\s+)?(?:online\s+|web\s+|little\s+|small\s+)?(?:store|shop|webshop)\b/i;
/** Selling somewhere else: link buttons, not a store (§4). */
const ELSEWHERE_RE =
  /\b(?:sell|selling|sold|shop|store|orders?|pre-?orders?)\b[^.!?\n]{0,40}\b(?:on|via|through)\s+(?:etsy|shopify|amazon|ebay|depop|vinted|facebook marketplace|instagram shop|tiktok shop|not on the high street|notonthehighstreet|redbubble|gumroad|bandcamp|big cartel|square|uber ?eats|doordash|grubhub|deliveroo|just eat|kickstarter|patreon|ko-fi)\b/i;
/** Ordering that happens off the site ("customers can order by phone", "pay by card in store"): not a request for
 * online ordering unless the sentence also says online. */
const OFFLINE_ORDER_RE =
  /\b(?:by|over the|via)\s+(?:phone|telephone|email|e-mail|text|whatsapp)\b|\b(?:call|phone|ring|email|text)\s+(?:us\s+)?to\s+(?:order|buy|book)\b|\bin[- ](?:person|store|shop)\b|\b(?:at|in)\s+(?:the|our)\s+(?:counter|door|till|register|shop|store|bakery|caf[eé]|restaurant|salon|market|stall)\b/i;
const ONLINE_RE = /\b(?:online|website|web ?site|cart|checkout)\b/i;
/** Hedged: "maybe sell online later". */
const HEDGE_RE =
  /\b(?:maybe|perhaps|might|later|eventually|someday|one day|in the future|down the line|not yet|at some point)\b/i;
/** The owner says no: "no online orders", "just show my products", "don't want a shop". "No online payments" isn't
 * one: a shop with cash on delivery or bank transfer is what they want (STORE-RETURN-PLAN section 4b). */
const STORE_DECLINED_RE =
  /\b(?:no|not|without|don'?t want|do not want|don'?t need|do not need|never)\s+(?:an?\s+|any\s+|to\s+)?(?:online\s+)?(?:store|shop|checkout|cart|online orders?|ordering|e-?commerce|sell(?:ing)?\s+online)\b|\bjust\s+(?:show|list|display)\s+(?:my|our|the)\s+(?:products|items|range|stock)\b/i;
/** Orders as requests the owner confirms, not a shop (section 4, rule 4): "an order request form", "send an order
 * request", "orders come to my inbox", "I confirm each order", "I invoice them myself", "people request and I call them
 * back". */
const REQUESTS_ONLY_RE =
  /\border\s+(?:requests?|enquir(?:y|ies)|inquir(?:y|ies))\b|\b(?:i|we)(?:'ll| will)?\s+(?:confirm\s+and\s+)?invoice\s+(?:them|it|each|every|customers|clients)\b|\b(?:orders?|requests?)\s+(?:to\s+)?(?:come|go|arrive|are sent|get sent|land)\s+(?:to|in|into)\s+(?:my|our|the)\s+(?:inbox|e-?mail|leads)\b|\b(?:i|we)(?:'ll| will)?\s+(?:confirm|approve)\s+(?:each|every|all)?\s*(?:the\s+)?orders?\b|\b(?:request|enquire|inquire)\s+(?:an?\s+)?orders?\b/i;

const OTHER_FEATURES: [SiteFeature, RegExp][] = [
  [
    'bookings',
    /\b(?:book|schedule|reserve)\s+(?:an?\s+|a\s+)?(?:appointments?|tables?|sessions?|classes|class|slots?|lessons?|consultations?)\s+online\b|\bonline\s+(?:booking|bookings|appointments?|scheduling|reservations?)\b|\b(?:customers|clients|people|patients|guests)\s+(?:can|could|to)\s+(?:book|schedule|reserve)\b|\bbooking\s+(?:system|calendar|widget|page)\b|\breservations?\s+system\b/i,
  ],
  [
    'members',
    /\bmember(?:s|ship)?\s+(?:area|login|portal|only|section)\b|\b(?:customers|clients|users|members|students)\s+(?:can\s+)?(?:log ?in|sign ?in|create\s+(?:an?\s+)?accounts?)\b|\b(?:user|customer|client|student)\s+accounts?\b|\blogin\s+(?:area|page|portal)\b/i,
  ],
  [
    'digital_downloads',
    /\b(?:sell|selling)\s+(?:my\s+|our\s+)?(?:[\w'-]+\s+){0,2}(?:downloads?|e-?books?|digital\s+(?:products?|goods|files|art)|pdfs?|presets|printables|online\s+courses?)\b|\bdigital\s+downloads?\b/i,
  ],
  [
    'subscriptions',
    /\bsubscription\s+(?:box|boxes|plans?|service)\b|\bmonthly\s+(?:subscription|membership|box)\b|\brecurring\s+(?:payments?|billing)\b/i,
  ],
  [
    'tickets',
    /\bsell\s+(?:[\w'-]+\s+){0,2}tickets\b|\bticket(?:ing|\s+sales)\b|\bevent\s+tickets\b/i,
  ],
  [
    'donations',
    /\b(?:accept|take|collect|receive)\s+(?:online\s+)?donations\b|\bdonat(?:e|ion)\s+(?:button|page|online)\b/i,
  ],
  [
    'marketplace',
    /\bmarketplace\b(?!\s+(?:on|at)\b)|\bmulti-?vendor\b|\b(?:other\s+)?(?:sellers|vendors|makers)\s+(?:can\s+)?(?:list|sell)\b/i,
  ],
  ['auctions', /\bauctions?\b|\bbidding\b|\bplace\s+bids?\b/i],
];

/** The matched words, a little wider, as the evidence quote. */
function quote(text: string, match: RegExpExecArray): string {
  const start = Math.max(0, match.index - 20);
  const end = Math.min(text.length, match.index + match[0].length + 20);
  return text.slice(start, end).replaceAll(/\s+/g, ' ').trim().slice(0, 200);
}

export interface FeatureScan {
  intents: FeatureIntent[];
  /** Features the owner said they don't want ("no online orders"): these win over any guess. */
  declined: SiteFeature[];
}

/**
 * AD2: the phrase scan of an owner's message(s). English only: elsewhere it finds nothing, and the model's reading
 * (AD1) stands. It never sets anything up alone (`mergeFeatureIntents` decides what it adds).
 */
export function scanFeatureIntents(text: string): FeatureScan {
  const intents: FeatureIntent[] = [];
  const declined: SiteFeature[] = [];
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => sentence.trim());
  const requests = sentences
    .map((sentence) => ({ sentence, match: REQUESTS_ONLY_RE.exec(sentence) }))
    .find((found) => found.match);
  if (requests?.match) {
    intents.push({
      feature: 'store',
      strength: 'explicit',
      evidence: quote(requests.sentence, requests.match),
      requestsOnly: true,
    });
  } else if (sentences.some((sentence) => STORE_DECLINED_RE.test(sentence))) {
    declined.push('store');
  } else {
    let store: FeatureIntent | null = null;
    for (const sentence of sentences) {
      const elsewhere = ELSEWHERE_RE.test(sentence);
      const hedged = HEDGE_RE.test(sentence);
      const strong = STORE_EXPLICIT.map((re) => re.exec(sentence)).find(Boolean);
      const selling = PLACE_SHOP_RE.test(sentence) ? null : STORE_SELLING_RE.exec(sentence);
      const wanted = PLACE_SHOP_RE.test(sentence) ? null : STORE_WANTED_RE.exec(sentence);
      const match = strong ?? selling ?? wanted;
      if (!match || (elsewhere && !strong)) {
        continue;
      }
      const offline = OFFLINE_ORDER_RE.test(sentence) && !ONLINE_RE.test(sentence);
      const strength: FeatureStrength =
        hedged || elsewhere || offline || (!strong && !selling) ? 'implied' : 'explicit';
      if (!store || (store.strength === 'implied' && strength === 'explicit')) {
        store = { feature: 'store', strength, evidence: quote(sentence, match) };
      }
    }
    if (store) {
      intents.push(store);
    }
  }
  for (const [feature, re] of OTHER_FEATURES) {
    for (const sentence of sentences) {
      const match = re.exec(sentence);
      if (match) {
        intents.push({
          feature,
          strength: HEDGE_RE.test(sentence) ? 'implied' : 'explicit',
          evidence: quote(sentence, match),
        });
        break;
      }
    }
  }
  return { intents, declined };
}

export interface FeatureMerge {
  features: FeatureIntent[];
  /** Explicit in the scan but missing from the model's list: added as `implied` (logged). */
  missed: SiteFeature[];
  /** In the model's list but not the scan (logged; the model reads any language). */
  modelOnly: SiteFeature[];
}

/** AD2: the model's reading, plus what it missed (as `implied`, never `explicit`), minus what the owner declined. */
export function mergeFeatureIntents(
  model: readonly FeatureIntent[],
  scan: FeatureScan,
): FeatureMerge {
  const features = model.filter((intent) => !scan.declined.includes(intent.feature));
  const missed: SiteFeature[] = [];
  for (const found of scan.intents) {
    if (
      found.strength === 'explicit' &&
      !features.some((intent) => intent.feature === found.feature)
    ) {
      missed.push(found.feature);
      features.push({ ...found, strength: 'implied' });
    }
  }
  const modelOnly = model
    .filter((intent) => !scan.intents.some((found) => found.feature === intent.feature))
    .map((intent) => intent.feature);
  // One entry per feature, the strongest.
  const unique = new Map<SiteFeature, FeatureIntent>();
  for (const intent of features) {
    const seen = unique.get(intent.feature);
    if (!seen || (seen.strength === 'implied' && intent.strength === 'explicit')) {
      unique.set(intent.feature, intent);
    }
  }
  return { features: [...unique.values()], missed, modelOnly };
}

/**
 * A new project's features from the owner's first message alone (no model list since PRODUCT-REVIEW §1). The store
 * keeps the scan's strength, so "customers can pre-order cakes" gets the order request form and its Leads line
 * (OF1.12). Every other feature stays implied: those scans fire on passing mentions ("customers can book by calling
 * us"), and an explicit one tells the first build to ask before building.
 */
export function firstMessageFeatures(text: string): FeatureIntent[] {
  const scan = scanFeatureIntents(text);
  const store = scan.intents.find((intent) => intent.feature === 'store');
  return mergeFeatureIntents([], scan).features.map((intent) =>
    intent.feature === 'store' && store ? store : intent,
  );
}

// --- AD3: decided in code -----------------------------------------------------------------------------------------

/** `ready`: can be set up now (the store on every plan, SR0.1). `needs_plan`: no longer reached by the store; kept for
 * a later feature that a plan gates. `needs_beta`: our team turned the account's
 * `apps` flag off (it's on for everyone otherwise, AD7).
 * `not_built`: the platform has no such block yet. `order_form` (OFFER-PLAN OF1.12): a store request gets product
 * pages and an order request form; orders arrive as leads. */
export const FEATURE_STATUSES = [
  'ready',
  'needs_plan',
  'needs_beta',
  'not_built',
  'order_form',
] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];

export interface ResolvedFeature extends FeatureIntent {
  status: FeatureStatus;
}

export interface FeatureAccount {
  /** The plan whose limits apply (`EntitlementService.currentPlan`), null without one. */
  plan: string | null;
}

/** AD3: every later step reads this, never the raw guess. */
export function resolveFeatures(
  account: FeatureAccount,
  detected: readonly FeatureIntent[],
): ResolvedFeature[] {
  return detected.map((intent) => ({
    ...intent,
    status:
      // STORE-RETURN-PLAN section 4: our store, unless the owner wants requests (rule 4: the order request form). Since
      // STORE-REMOVAL-PLAN SX1 every store request is the order request form.
      intent.feature === 'store'
        ? intent.requestsOnly || !BUILT_SITE_FEATURES.includes('store')
          ? 'order_form'
          : 'ready'
        : !BUILT_SITE_FEATURES.includes(intent.feature)
          ? 'not_built'
          : account.plan === 'pro' || account.plan === 'business' || account.plan === 'custom'
            ? 'ready'
            : 'needs_plan',
  }));
}

/**
 * AD5: the one line the owner reads under the reply when something they asked for wasn't set up. Fixed text, so it's
 * always said and always the same; null when there's nothing to say (ready, or only implied).
 */
export function featureNoticeText(
  resolved: readonly ResolvedFeature[],
  /** Undefined on a self-hosted install without email: the owner is the admin and turns it on there. */
  supportEmail: string | undefined,
): string | null {
  const lines = resolved
    .filter((feature) => feature.strength === 'explicit' && feature.status !== 'ready')
    .map((feature) => {
      switch (feature.status) {
        case 'needs_plan':
          return 'Your shop is built with ordering paused: customers can order once you upgrade to Pro on the Billing page.';
        case 'order_form':
          return 'Orders come in as requests in your Leads inbox.';
        case 'needs_beta':
          return supportEmail
            ? `${capitalize(FEATURE_LABELS[feature.feature])} is switched off for your account right now, so I built your project without it. Email ${supportEmail} and we'll switch it on.`
            : `${capitalize(FEATURE_LABELS[feature.feature])} is switched off for your account right now, so I built your project without it. Turn it on in the admin, under Features.`;
        default:
          return `I can't set up ${FEATURE_LABELS[feature.feature]} yet. Tell me if you'd like ${FEATURE_FALLBACKS[feature.feature]} instead.`;
      }
    });
  return lines.length > 0 ? [...new Set(lines)].join(' ') : null;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** AD4/AD5: what the build model is told about the features, so its copy never promises one the site doesn't have. */
export function featureBuildNote(
  resolved: readonly ResolvedFeature[],
  firstBuild: boolean,
): string | null {
  const notes: string[] = [];
  for (const feature of resolved) {
    const label = FEATURE_LABELS[feature.feature];
    // STORE-RETURN-PLAN section 4, rule 4: the owner wants orders as requests. Never a "not built in" line.
    if (feature.status === 'order_form') {
      notes.push(
        feature.strength === 'explicit'
          ? `The owner wants to take orders as requests (they said: "${feature.evidence}"): build the products or menu as pages (prices only if the owner gave them; never invent products or prices) and an order request form, so orders arrive in the owner's Leads inbox and the owner is emailed. Every ordering request in their requirements (orders, pre-orders, custom orders) is this one form, even where a requirement says orders are saved or lists their details: a <LeadForm formKey="order" submitLabel="Send order request" message="required"> where people order, with a messageLabel and messagePlaceholder naming what to write (for a custom cake: which cake, size, pickup date and any note). Only a LeadForm reaches the owner: never save orders to a database table or add an orders collection, screen or action for them. Its button is off in the preview, so don't test it with verify_project: the page check sends it on the built page. Never add a cart, a checkout, "Buy now" or card payments, and never call add_feature with "store". A line about it is added under your reply for you.`
          : `The owner may sell later (they said: "${feature.evidence}"). Build the site without a shop or checkout and don't promise online ordering; a simple order request form (a <LeadForm>) is fine where it fits.`,
      );
      continue;
    }
    // SR0.1: every plan has the store. PROTOTYPE-QUALITY-PLAN PQ1.4: how its pages are built is STORE_BUILD_STEPS.
    // BUILDER-ENHANCEMENTS EN11: a first build's store is set up by code before the build (pages, samples, photos, cash
    // and bank transfer); a later turn that adds one sets it up with add_feature and fills it itself.
    if (
      (feature.status === 'ready' || feature.status === 'needs_plan') &&
      feature.feature === 'store'
    ) {
      const bank =
        'Ask for bank details (under the field key bankDetails, saved to the store for you) or their own way to pay with request_details, never a placeholder.';
      notes.push(
        feature.strength !== 'explicit'
          ? `The owner may want to sell online later (they said: "${feature.evidence}"). Build the site without a shop; don't promise online ordering. A chip offering it is added for you.`
          : firstBuild
            ? `The owner wants to sell online (they said: "${feature.evidence}"). The store is already set up: the shop, product, cart, checkout and order pages, sample products with photos, and cash on delivery and bank transfer as the ways to pay. Don't set it up again or add products. Never put placeholder bank details on a page: the owner is asked for them after the build. ${STORE_BUILD_STEPS.join(' ')}`
            : `The owner wants to sell online (they said: "${feature.evidence}"). Early on, call add_feature with feature "store" (it sets the store's currency from where the business is). Buyers pay cash on delivery or pickup and by bank transfer unless the owner chose otherwise (update_store_settings, payments). ${bank} Cards are the owner's own Stripe, which they connect in Cloud, Store, Card payments. ${STORE_FILL_STEP} ${STORE_BUILD_STEPS.join(' ')}`,
      );
    } else if (feature.status !== 'ready' && feature.strength === 'explicit') {
      notes.push(
        `The owner asked for ${label} (they said: "${feature.evidence}"), which this site can't have yet. Do not substitute a different product. Ask the owner whether they want ${FEATURE_FALLBACKS[feature.feature]} before building it. Never write copy that promises ${label}, online ordering, booking or accounts the site doesn't have. Don't explain why in your reply: a line about it is added under your reply for you.`,
      );
    }
  }
  return notes.length > 0 ? `(${notes.join(' ')})` : null;
}

/** AD4: the chip a ready, implied store gets after the build. A yes routes to the build lane (lanes.ts). */
export const OFFER_STORE_CHIP = 'Let customers order online';

/** "Maybe later": a hint, not a request. */
export function isHedged(text: string): boolean {
  return HEDGE_RE.test(text);
}

/** AD6: a message asking for a store on a later turn ("add a shop", "I want to take online orders"). */
export function asksForStore(text: string): boolean {
  const scan = scanFeatureIntents(text);
  return (
    scan.declined.length === 0 &&
    (scan.intents.some((intent) => intent.feature === 'store') || text.trim() === OFFER_STORE_CHIP)
  );
}
