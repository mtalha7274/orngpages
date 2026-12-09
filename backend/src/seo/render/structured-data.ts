import type { RenderAsset, SiteManifest, SitePage, SiteSettings } from '@repo/shared';
import { buildLocalBusinessJsonLd } from '@repo/site-components/server';

/**
 * ANALYTICS-SEO-PLAN AS1.6: the schema.org type for a business, from the free-text business type the intake or the
 * agent saved ("pool-spa", "hair salon", "Italian restaurant"). First match wins, so the specific words come first.
 * Unknown types stay `LocalBusiness`.
 */
const BUSINESS_TYPES: [RegExp, string][] = [
  [/\bplumb/, 'Plumber'],
  [/\belectric/, 'Electrician'],
  [/\bhvac\b|heating|air.?condition/, 'HVACBusiness'],
  [/plumbing-hvac-electrical/, 'HomeAndConstructionBusiness'],
  [/\broof/, 'RoofingContractor'],
  [/\bpaint(er|ing)\b/, 'HousePainter'],
  [/locksmith/, 'Locksmith'],
  [/\bmov(ing|ers)\b/, 'MovingCompany'],
  [/contractor|handyman|builder|construction|renovat|remodel/, 'GeneralContractor'],
  [/pool|landscap|garden|lawn|clean|maid|pest/, 'HomeAndConstructionBusiness'],
  [/\bnail/, 'NailSalon'],
  [/hair|barber|salon-barber/, 'HairSalon'],
  [/day spa/, 'DaySpa'],
  [/beauty|salon|lash|brow|makeup|beauty-spa/, 'BeautySalon'],
  [/\btattoo/, 'TattooParlor'],
  [/\bgym\b|fitness|yoga|pilates|crossfit/, 'ExerciseGym'],
  [/bakery|\bcakes?\b|patisserie/, 'Bakery'],
  [/restaurant/, 'Restaurant'],
  [/caf[eé]|coffee/, 'CafeOrCoffeeShop'],
  [/\bbar\b|\bpub\b|brewery/, 'BarOrPub'],
  [/pizz|bistro|diner|grill|sushi|kitchen/, 'Restaurant'],
  [/cater/, 'FoodEstablishment'],
  [/dentist|dental/, 'Dentist'],
  [/physio/, 'Physiotherapy'],
  [/clinic|doctor|medical/, 'MedicalClinic'],
  [/\bvet\b|veterinar/, 'VeterinaryCare'],
  [/pet shop|pet store/, 'PetStore'],
  [/lawyer|attorney|law firm|legal/, 'LegalService'],
  [/accountant|accounting|bookkeep|\btax\b/, 'AccountingService'],
  [/real estate|realtor|estate agent/, 'RealEstateAgent'],
  [/insurance/, 'InsuranceAgency'],
  [/car wash/, 'AutoWash'],
  [/mechanic|auto repair|car repair|garage/, 'AutoRepair'],
  [/hotel/, 'Hotel'],
  [/b&b|bed and breakfast|guest ?house/, 'BedAndBreakfast'],
  [/florist|flower/, 'Florist'],
  [/jewel/, 'JewelryStore'],
  [/book ?(shop|store)/, 'BookStore'],
  [/cloth|boutique|fashion|apparel|womenswear|menswear/, 'ClothingStore'],
  [/\bshop\b|\bstore\b|candle|gift/, 'Store'],
  [/photograph|coach|consult|agency|professional|design/, 'ProfessionalService'],
];

export function businessSchemaType(businessType: string | null | undefined): string {
  const text = (businessType ?? '').toLowerCase();
  return BUSINESS_TYPES.find(([pattern]) => pattern.test(text))?.[1] ?? 'LocalBusiness';
}

export interface SiteJsonLdInput {
  settings: SiteSettings;
  siteUrl: string;
  assets: Readonly<Record<string, RenderAsset>>;
  siteName: string;
  businessType?: string | null;
  /** The project's intent: an app (a dating app, a booking tool) isn't a local business. */
  kind?: 'website' | 'app' | 'mixed';
}

function safe(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

/** The home page's data: the business (or, for apps, the organisation) plus `WebSite` for the site name in results. */
export function siteJsonLd(input: SiteJsonLdInput): string {
  const url = `${input.siteUrl}/`;
  const website = { '@type': 'WebSite', name: input.siteName, url };
  const business = buildLocalBusinessJsonLd(input.settings, input.siteUrl, input.assets);
  delete business['@context'];
  if (input.kind === 'app') {
    const { name, logo, sameAs, email } = business;
    return safe({
      '@context': 'https://schema.org',
      '@graph': [
        website,
        {
          '@type': 'Organization',
          name: name ?? input.siteName,
          url,
          ...(logo ? { logo } : {}),
          ...(email ? { email } : {}),
          ...(sameAs ? { sameAs } : {}),
        },
      ],
    });
  }
  return safe({
    '@context': 'https://schema.org',
    '@graph': [website, { ...business, '@type': businessSchemaType(input.businessType) }],
  });
}

/** `BreadcrumbList` for a nested page (`/services/pools`): Home, then each parent that's a page, then the page. */
export function breadcrumbJsonLd(
  manifest: SiteManifest,
  page: SitePage,
  siteUrl: string,
): string | undefined {
  const parts = page.path.split('/').filter(Boolean);
  if (parts.length < 2) {
    return undefined;
  }
  const home = manifest.pages.find((candidate) => candidate.path === '/');
  const crumbs: { name: string; path: string }[] = [{ name: home?.navLabel ?? 'Home', path: '/' }];
  for (let depth = 1; depth < parts.length; depth += 1) {
    const path = `/${parts.slice(0, depth).join('/')}`;
    const parent = manifest.pages.find((candidate) => candidate.path === path);
    if (parent) {
      crumbs.push({ name: parent.navLabel ?? parent.title, path });
    }
  }
  crumbs.push({ name: page.navLabel ?? page.title, path: page.path });
  return safe({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: `${siteUrl}${crumb.path === '/' ? '/' : crumb.path}`,
    })),
  });
}
