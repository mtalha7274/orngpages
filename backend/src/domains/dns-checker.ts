import { createHmac } from 'node:crypto';
import type { DomainDiagnosticsRecord } from '@repo/shared/domains';
import { Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { DNS_RESOLVER, type DnsRecordType, type DnsResolverPort } from './dns-resolver';
import { PINNED_FETCHER, type PinnedFetcher } from './pinned-fetch';

export interface DnsCheckResult {
  records: DomainDiagnosticsRecord[];
  /** Records to delete that don't decide the status (an apex `AAAA` that isn't ours, N5.4). */
  extraRecords: DomainDiagnosticsRecord[];
  /** `.well-known/orngpages-verify` matched — only meaningful once both records are `found` (B12.4.3). */
  reachable: boolean;
}

/** Cloudflare's proxy ranges (https://www.cloudflare.com/ips/, also in infra/Caddyfile). An answer inside them
 * means the owner left the orange cloud on, so traffic never reaches us directly. */
const CLOUDFLARE_IPV4_RANGES = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
].map((cidr) => {
  const [base, bits] = cidr.split('/');
  return { base: ipv4ToInt(base!), mask: bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0 };
});

const CLOUDFLARE_IPV6_PREFIXES = [
  '2400:cb00:',
  '2606:4700:',
  '2803:f800:',
  '2405:b500:',
  '2405:8100:',
  '2a06:98c',
  '2c0f:f248:',
];

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((total, octet) => ((total << 8) + Number(octet)) >>> 0, 0);
}

function isCloudflareIpv4(ip: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return false;
  }
  const value = ipv4ToInt(ip);
  return CLOUDFLARE_IPV4_RANGES.some(
    ({ base, mask }) => (value & mask) >>> 0 === (base & mask) >>> 0,
  );
}

/** B12.4.1-3: resolves the two records a connection needs, applies the acceptance rules (CNAME flattening,
 * no foreign apex IPs), and proves reachability once DNS looks right. */
@Injectable()
export class DnsChecker {
  constructor(
    @Inject(DNS_RESOLVER) private readonly resolver: DnsResolverPort,
    @Inject(PINNED_FETCHER) private readonly pinnedFetcher: PinnedFetcher,
    private readonly config: AppConfigService,
  ) {}

  async check(connection: { apexHostname: string; hostname: string }): Promise<DnsCheckResult> {
    const { SITES_IPV4, SITES_IPV6, SITES_CNAME_TARGET, DNS_RESOLVERS } =
      this.config.get('hosting');

    const apexA = await this.majority(DNS_RESOLVERS, connection.apexHostname, 'A');
    const wwwCname = await this.majority(DNS_RESOLVERS, connection.hostname, 'CNAME');
    const wwwA =
      wwwCname.length === 0 ? await this.majority(DNS_RESOLVERS, connection.hostname, 'A') : [];
    const apexAaaa = await this.majority(DNS_RESOLVERS, connection.apexHostname, 'AAAA');

    const records = [
      this.evaluateApex(apexA, SITES_IPV4),
      this.evaluateWww(wwwCname, wwwA, SITES_CNAME_TARGET, SITES_IPV4),
    ];

    const reachable =
      records.every((record) => record.finding === 'found') &&
      (await this.proveReachability(connection.hostname));

    return { records, extraRecords: this.evaluateApexAaaa(apexAaaa, SITES_IPV6), reachable };
  }

  /** A record only counts `found` when a strict majority of `DNS_RESOLVERS` return the exact same answer
   * set (B12.4.1) — anything else (a tie, or resolvers disagreeing) is treated as not-yet-found rather than
   * guessed at. */
  private async majority(
    servers: string[],
    hostname: string,
    type: DnsRecordType,
  ): Promise<string[]> {
    const answers = await Promise.all(
      servers.map((server) => this.resolver.resolve(server, hostname, type)),
    );
    const counts = new Map<string, { count: number; values: string[] }>();
    for (const values of answers) {
      const key = values.toSorted().join(',');
      const entry = counts.get(key) ?? { count: 0, values };
      entry.count += 1;
      counts.set(key, entry);
    }
    let winner = { count: 0, values: [] as string[] };
    for (const entry of counts.values()) {
      if (entry.count > winner.count) {
        winner = entry;
      }
    }
    return winner.count * 2 > servers.length ? winner.values : [];
  }

  private evaluateApex(values: string[], sitesIpv4: string): DomainDiagnosticsRecord {
    if (values.length === 0) {
      return this.missing('A', '@');
    }
    if (values.every((value) => value === sitesIpv4)) {
      return { type: 'A', host: '@', finding: 'found', observedValue: sitesIpv4, hint: null };
    }
    const others = values.filter((value) => value !== sitesIpv4);
    let hint = `It points to ${values.join(', ')}. Change it to ${sitesIpv4}.`;
    if (others.every(isCloudflareIpv4)) {
      hint = 'Cloudflare is proxying this record. Set it to "DNS only" (grey cloud).';
    } else if (values.includes(sitesIpv4)) {
      hint = `Delete the other @ record pointing to ${others.join(', ')} (usually a parking page).`;
    }
    return { type: 'A', host: '@', finding: 'wrong', observedValue: values.join(', '), hint };
  }

  /** N5.4: a registrar's default IPv6 parking record sends IPv6 visitors elsewhere. Advice only. */
  private evaluateApexAaaa(
    values: string[],
    sitesIpv6: string | undefined,
  ): DomainDiagnosticsRecord[] {
    const foreign = values.filter((value) => value.toLowerCase() !== sitesIpv6?.toLowerCase());
    if (foreign.length === 0) {
      return [];
    }
    // Cloudflare's own IPv6 answers come with a proxied A record, whose hint already says what to do.
    const proxied = foreign.every((value) =>
      CLOUDFLARE_IPV6_PREFIXES.some((prefix) => value.toLowerCase().startsWith(prefix)),
    );
    return [
      {
        type: 'AAAA',
        host: '@',
        finding: 'wrong',
        observedValue: foreign.join(', '),
        hint: proxied
          ? 'Cloudflare is proxying this domain. Set its records to "DNS only" (grey cloud).'
          : 'Delete this record. It sends some visitors to an old page.',
      },
    ];
  }

  /** Accepts either a CNAME to `SITES_CNAME_TARGET` or A answers flattened to `SITES_IPV4` (B12.4.2). */
  private evaluateWww(
    cname: string[],
    aRecords: string[],
    cnameTarget: string,
    sitesIpv4: string,
  ): DomainDiagnosticsRecord {
    const normalizedTarget = cnameTarget.replace(/\.$/, '').toLowerCase();
    if (cname.some((value) => value.replace(/\.$/, '').toLowerCase() === normalizedTarget)) {
      return { type: 'CNAME', host: 'www', finding: 'found', observedValue: cname[0]!, hint: null };
    }
    if (aRecords.length > 0 && aRecords.every((value) => value === sitesIpv4)) {
      return { type: 'CNAME', host: 'www', finding: 'found', observedValue: sitesIpv4, hint: null };
    }
    if (cname.length === 0 && aRecords.length === 0) {
      return this.missing('CNAME', 'www');
    }
    const observed = cname[0] ?? aRecords.join(', ');
    const proxied = cname.length === 0 && aRecords.every(isCloudflareIpv4);
    return {
      type: 'CNAME',
      host: 'www',
      finding: 'wrong',
      observedValue: observed,
      hint: proxied
        ? 'Cloudflare is proxying this record. Set it to "DNS only" (grey cloud).'
        : `It points to ${observed}. Change it to ${cnameTarget}.`,
    };
  }

  private missing(type: string, host: string): DomainDiagnosticsRecord {
    return {
      type,
      host,
      finding: 'missing',
      observedValue: null,
      hint: 'Not seen yet. New records can take a few minutes to show up.',
    };
  }

  private async proveReachability(hostname: string): Promise<boolean> {
    const { TLS_ASK_SECRET, SITES_IPV4 } = this.config.get('hosting');
    const expected = createHmac('sha256', TLS_ASK_SECRET).update(hostname).digest('hex');
    try {
      // B14.1.3: connects straight to our own SITES_IPV4 rather than letting `hostname` resolve on its
      // own — otherwise a domain could pass the earlier DNS check pointed at us, then rebind to an internal
      // address by the time this request actually fires.
      const response = await this.pinnedFetcher.fetch(hostname, SITES_IPV4, {
        path: '/.well-known/orngpages-verify',
        protocol: 'http',
        timeoutMs: 5_000,
      });
      if (response.status < 200 || response.status >= 300) {
        return false;
      }
      return (await response.text()).trim() === expected;
    } catch {
      return false;
    }
  }
}
