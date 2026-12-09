import type { DnsRecordType, DnsResolverPort } from '../../src/domains/dns-resolver';

/** Scripted DNS (B1.8.3): `set('www.example.com', 'CNAME', ['sites.example.net'])` answers the same on every
 * resolver server unless a server-specific answer is set, so propagation can be simulated too. */
export class FakeDnsResolver implements DnsResolverPort {
  private readonly records = new Map<string, string[]>();

  set(hostname: string, type: DnsRecordType, values: string[], server = '*'): void {
    this.records.set(`${server}|${hostname.toLowerCase()}|${type}`, values);
  }

  resolve(server: string, hostname: string, type: DnsRecordType): Promise<string[]> {
    const key = `${hostname.toLowerCase()}|${type}`;
    return Promise.resolve(
      this.records.get(`${server}|${key}`) ?? this.records.get(`*|${key}`) ?? [],
    );
  }

  clear(): void {
    this.records.clear();
  }
}
