import type { DomainInstructions, Registrar } from '@repo/shared/domains';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/** TTL option name shown per-registrar's own UI conventions (B12.2.3). */
const TTL_LABEL: Record<Registrar, string> = {
  godaddy: '1 Hour',
  namecheap: 'Automatic',
  squarespace: 'Automatic',
  cloudflare: 'Auto',
  other: 'Auto',
};

/** B12.2.1/.3: the two records every connection needs, with registrar-flavored host/TTL labels. */
@Injectable()
export class DomainInstructionsBuilder {
  constructor(private readonly config: AppConfigService) {}

  build(registrar: Registrar): DomainInstructions {
    const { SITES_IPV4, SITES_CNAME_TARGET } = this.config.get('hosting');
    const ttl = TTL_LABEL[registrar];
    return {
      registrar,
      records: [
        { type: 'A', host: '@', value: SITES_IPV4, ttl },
        { type: 'CNAME', host: 'www', value: SITES_CNAME_TARGET, ttl },
      ],
    };
  }
}
