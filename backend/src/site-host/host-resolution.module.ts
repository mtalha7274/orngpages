import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeploymentEntity, DomainConnectionEntity, ProjectEntity } from '../database/entities';
import { RedisModule } from '../redis/redis.module';
import { HostResolverService } from './host-resolver.service';
import { SiteCacheInvalidationService } from './site-cache-invalidation.service';

/** Host → site, with its caches and their pub/sub invalidation. Shared by the `sites` host and the App API (`apps`). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, DeploymentEntity, DomainConnectionEntity]),
    RedisModule,
  ],
  providers: [HostResolverService, SiteCacheInvalidationService],
  exports: [HostResolverService],
})
export class HostResolutionModule {}
