import type { Registrar } from '@repo/shared/domains';
import { Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { DNS_RESOLVER, type DnsResolverPort } from './dns-resolver';

const NS_SUFFIX_TO_REGISTRAR: [suffix: string, registrar: Registrar][] = [
  ['domaincontrol.com', 'godaddy'],
  ['registrar-servers.com', 'namecheap'],
  ['squarespacedns.com', 'squarespace'],
  ['googledomains.com', 'squarespace'],
  ['ns.cloudflare.com', 'cloudflare'],
];

/** B12.2.2: guesses the registrar from the apex's NS records, for the copy-paste guide's screenshots. Best
 * effort — an unrecognized or unresolvable NS set just falls back to `other`. */
@Injectable()
export class RegistrarDetector {
  constructor(
    @Inject(DNS_RESOLVER) private readonly resolver: DnsResolverPort,
    private readonly config: AppConfigService,
  ) {}

  async detect(apexHostname: string): Promise<Registrar> {
    const { DNS_RESOLVERS } = this.config.get('hosting');
    const nsRecords = await this.resolver.resolve(DNS_RESOLVERS[0]!, apexHostname, 'NS');
    for (const ns of nsRecords) {
      const match = NS_SUFFIX_TO_REGISTRAR.find(([suffix]) => ns.toLowerCase().includes(suffix));
      if (match) {
        return match[1];
      }
    }
    return 'other';
  }
}
