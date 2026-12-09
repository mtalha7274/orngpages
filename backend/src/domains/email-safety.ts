import { Resolver } from 'node:dns/promises';
import type { DomainEmailCheck } from '@repo/shared/domains';

/** Mail hosts → the provider owners know by name. */
const PROVIDERS: [RegExp, string][] = [
  [/(?:google|googlemail)\.com\.?$/i, 'Google Workspace'],
  [/(?:outlook|office365|protection\.outlook)\.com\.?$/i, 'Microsoft 365'],
  [/zoho\.(?:com|eu|in)\.?$/i, 'Zoho Mail'],
  [/secureserver\.net\.?$/i, 'GoDaddy email'],
  [/privateemail\.com\.?$/i, 'Namecheap Private Email'],
  [/(?:icloud|me)\.com\.?$/i, 'iCloud Mail'],
  [/proton(?:mail)?\.ch\.?$/i, 'Proton Mail'],
  [/mx\.cloudflare\.net\.?$/i, 'Cloudflare Email Routing'],
  [/(?:ionos|1and1|kundenserver)\.\w+\.?$/i, 'IONOS email'],
  [/fastmail\.com\.?$/i, 'Fastmail'],
];

/**
 * EXPERIENCE-PLAN U8.1: connecting a domain never breaks the owner's email. We only ever ask for the website
 * records (A on `@`, CNAME on `www`), so mail (MX) is untouched; this finds the email they have so the domain
 * screen can say so by name, before anything changes, and warn against the one thing that would break it
 * (moving the nameservers).
 */
export async function checkDomainEmail(apexHostname: string): Promise<DomainEmailCheck> {
  const resolver = new Resolver({ timeout: 3_000, tries: 1 });
  resolver.setServers(['1.1.1.1', '8.8.8.8']);
  let exchanges: string[] = [];
  try {
    exchanges = (await resolver.resolveMx(apexHostname))
      .toSorted((a, b) => a.priority - b.priority)
      .map((record) => record.exchange)
      .filter(Boolean);
  } catch {
    exchanges = [];
  }
  const provider =
    exchanges
      .map((exchange) => PROVIDERS.find(([pattern]) => pattern.test(exchange))?.[1])
      .find(Boolean) ?? null;
  return { hasEmail: exchanges.length > 0, provider, mailServers: exchanges.slice(0, 3) };
}
