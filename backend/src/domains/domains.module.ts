import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { AuthModule } from '../auth/auth.module';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { DomainConnectionEntity, ProjectEntity } from '../database/entities';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { DNS_RESOLVER, NodeDnsResolver } from './dns-resolver';
import { DnsChecker } from './dns-checker';
import { DomainInstructionsBuilder } from './domain-instructions';
import { DomainsController } from './domains.controller';
import { DomainsService } from './domains.service';
import { NodePinnedFetcher, PINNED_FETCHER } from './pinned-fetch';
import { RegistrarDetector } from './registrar-detector';

/**
 * Api-process module: connect/get/check/remove, plus the nightly-equivalent-but-per-minute sweeper (B12.4.5).
 * Provides its own `ProjectAccessGuard` (see `ContactsApiModule`'s note) rather than relying solely on
 * `AuthModule`'s exported instance, alongside still importing `AuthModule` for anything else this module
 * needs from it later.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([DomainConnectionEntity, ProjectEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.domains }),
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }),
    AuthModule,
    NotificationsModule,
  ],
  controllers: [DomainsController],
  providers: [
    DomainsService,
    DnsChecker,
    RegistrarDetector,
    DomainInstructionsBuilder,
    ProjectAccessGuard,
    { provide: DNS_RESOLVER, useClass: NodeDnsResolver },
    { provide: PINNED_FETCHER, useClass: NodePinnedFetcher },
  ],
  exports: [DomainsService],
})
export class DomainsModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.domains) private readonly domainsQueue: Queue) {}

  /** B12.4.5: a sweeper every minute enqueues any connection whose `nextCheckAt` is due, so a lost/delayed
   * job never permanently stalls a connection's polling. */
  async onModuleInit(): Promise<void> {
    await this.domainsQueue.upsertJobScheduler(
      'domain-check-sweep',
      { every: 60_000 },
      { name: 'sweep' },
    );
  }
}
