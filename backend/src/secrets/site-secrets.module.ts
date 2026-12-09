import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SiteSecretEntity, SiteSecretEventEntity } from '../database/entities';
import { SiteSecretsService } from './site-secrets.service';

/** DY4.1: owners' secrets. Imported by the api and worker modules only, never by the `apps` process. */
@Module({
  imports: [TypeOrmModule.forFeature([SiteSecretEntity, SiteSecretEventEntity])],
  providers: [SiteSecretsService],
  exports: [SiteSecretsService],
})
export class SiteSecretsModule {}
