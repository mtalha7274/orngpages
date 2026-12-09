import { Resolver } from 'node:dns/promises';
import { Injectable } from '@nestjs/common';

export type DnsRecordType = 'A' | 'AAAA' | 'CNAME' | 'NS';

export const DNS_RESOLVER = Symbol('DNS_RESOLVER');

/** One resolver server's view of one record (B12.4.1). Abstracted so `DnsChecker` can run against a fake in
 * tests (B12.7.2) instead of the real network. */
export interface DnsResolverPort {
  /** Resolves `hostname`'s `type` records via the resolver at `server`. `[]` for NXDOMAIN/no records —
   * never throws for a normal "not found". */
  resolve(server: string, hostname: string, type: DnsRecordType): Promise<string[]>;
}

const TIMEOUT_MS = 3_000;

/** `dns.promises.Resolver` per call, pointed at one server at a time (B12.4.1). */
@Injectable()
export class NodeDnsResolver implements DnsResolverPort {
  async resolve(server: string, hostname: string, type: DnsRecordType): Promise<string[]> {
    // Two tries, so one dropped UDP packet doesn't read as "no record" (DOMAIN-CONNECT-PLAN N3.2).
    const resolver = new Resolver({ timeout: TIMEOUT_MS, tries: 2 });
    resolver.setServers([server]);
    try {
      switch (type) {
        case 'A':
          return await resolver.resolve4(hostname);
        case 'AAAA':
          return await resolver.resolve6(hostname);
        case 'CNAME':
          return await resolver.resolveCname(hostname);
        case 'NS':
          return await resolver.resolveNs(hostname);
        default:
          return [];
      }
    } catch {
      // ENODATA/ENOTFOUND/timeout all mean "nothing found" for our purposes.
      return [];
    }
  }
}
