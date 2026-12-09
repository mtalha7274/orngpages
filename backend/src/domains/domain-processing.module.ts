import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EntitlementModule } from '../plans/entitlement.module';
import { DomainConnectionEntity, ProjectEntity } from '../database/entities';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { DnsChecker } from './dns-checker';
import { DomainCheckProcessor } from './domain-check.processor';
import { DomainInstructionsBuilder } from './domain-instructions';
import { DomainsService } from './domains.service';
import { DNS_RESOLVER, NodeDnsResolver } from './dns-resolver';
import { NodePinnedFetcher, PINNED_FETCHER } from './pinned-fetch';
import { RegistrarDetector } from './registrar-detector';

/** Worker-process counterpart of `DomainsModule`: consumes the `domains` queue (B12.4). No controller;
 * never imported by the api process. */
@Module({
  imports: [
    TypeOrmModule.forFeature([DomainConnectionEntity, ProjectEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.domains }),
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }),
    NotificationsModule,
    EntitlementModule,
  ],
  providers: [
    DomainsService,
    DnsChecker,
    RegistrarDetector,
    DomainInstructionsBuilder,
    DomainCheckProcessor,
    { provide: DNS_RESOLVER, useClass: NodeDnsResolver },
    { provide: PINNED_FETCHER, useClass: NodePinnedFetcher },
  ],
})
export class DomainProcessingModule {}
