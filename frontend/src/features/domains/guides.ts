import type { Registrar } from '@repo/shared/domains';

export interface RegistrarGuide {
  label: string;
  dnsSettingsUrl: string | null;
  steps: string[];
  pitfalls: string[];
}

/**
 * Step text per registrar (F11.6.3), kept as data so wording updates don't touch any component. Short on purpose
 * (DOMAIN-CONNECT-PLAN N4.4): the records table above already holds the values, so steps only say where to click.
 */
export type GuideRegistrar = Registrar;

export const REGISTRAR_GUIDES: Record<GuideRegistrar, RegistrarGuide> = {
  godaddy: {
    label: 'GoDaddy',
    dnsSettingsUrl: 'https://dcc.godaddy.com/manage',
    steps: [
      'Open "My Products", then "DNS" next to your domain.',
      'Delete any A record on "@" that points somewhere else (a parking page).',
      'Add the 2 records above. Leave TTL at its default.',
      'Save.',
    ],
    pitfalls: ['Type only "@" or "www" in the Name field, not your full domain.'],
  },
  namecheap: {
    label: 'Namecheap',
    dnsSettingsUrl: 'https://ap.www.namecheap.com/domains/list',
    steps: [
      'Open "Domain List", click "Manage", then the "Advanced DNS" tab.',
      'Delete any "A Record" or "URL Redirect Record" on "@" (the parking page).',
      'Click "Add New Record" for each of the 2 records above.',
      'Save with the green checkmark.',
    ],
    pitfalls: [],
  },
  squarespace: {
    label: 'Squarespace',
    dnsSettingsUrl: 'https://account.squarespace.com/domains',
    steps: [
      'Open "Domains", pick your domain, then "DNS Settings".',
      'Under "Custom Records", delete any record already on "@" or "www".',
      'Add the 2 records above. They save automatically.',
    ],
    pitfalls: ['Don\'t see "Custom Records"? Turn on "Use custom records" first.'],
  },
  cloudflare: {
    label: 'Cloudflare',
    dnsSettingsUrl: 'https://dash.cloudflare.com/?to=/:account/:zone/dns/records',
    steps: [
      'Open your domain, then "DNS" → "Records".',
      'Delete any A, AAAA or CNAME record already on "@" or "www".',
      'Add the 2 records above, and set "Proxy status" to "DNS only" (grey cloud) on both.',
      'Save.',
    ],
    pitfalls: ["The orange cloud must be off, or your project can't get its security certificate."],
  },
  other: {
    label: 'your domain provider',
    dnsSettingsUrl: null,
    steps: [
      'Sign in where you bought your domain and open its DNS settings ("DNS", "Zone editor" or "Records").',
      'Delete any record already on "@" or "www".',
      'Add the 2 records above, then save.',
    ],
    pitfalls: ['If there\'s a "proxy" toggle (an orange cloud), turn it off.'],
  },
};

export function guideFor(registrar: Registrar | null): RegistrarGuide {
  return REGISTRAR_GUIDES[tabFor(registrar)];
}

export function tabFor(registrar: Registrar | null): GuideRegistrar {
  return registrar && registrar in REGISTRAR_GUIDES ? registrar : 'other';
}

/** DOMAIN-PAGE-DESIGN K4: straight to the DNS screen of the providers small businesses use. The detected ones have
 * full guides above; these extra ones are links only (no detection, no tab). */
export const DNS_LINKS: { key: string; label: string; url: string }[] = [
  ...(Object.entries(REGISTRAR_GUIDES) as [GuideRegistrar, RegistrarGuide][])
    .filter(([, guide]) => guide.dnsSettingsUrl)
    .map(([key, guide]) => ({ key, label: guide.label, url: guide.dnsSettingsUrl! })),
  { key: 'porkbun', label: 'Porkbun', url: 'https://porkbun.com/account/domainsSpeedy' },
  { key: 'hostinger', label: 'Hostinger', url: 'https://hpanel.hostinger.com/domains' },
  {
    key: 'google-cloud',
    label: 'Google Cloud DNS',
    url: 'https://console.cloud.google.com/net-services/dns/zones',
  },
  { key: 'ionos', label: 'IONOS', url: 'https://my.ionos.com/domains' },
];
