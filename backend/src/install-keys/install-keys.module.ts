import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformSettingEntity } from '../database/entities';
import { RedisModule } from '../redis/redis.module';
import { InstallKeysController } from './install-keys.controller';
import { InstallKeysService } from './install-keys.service';

/**
 * OPEN-SOURCE-PLAN OS2.2.2: a self-hosted owner's keys, loaded under the env's in every process that reads keys (api,
 * worker, sites). Not the apps process: it reads none, and its database login can't read platform_settings.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([PlatformSettingEntity]), RedisModule],
  providers: [InstallKeysService],
  exports: [InstallKeysService],
})
export class InstallKeysModule {}

/** The Keys page's routes, on the api only. */
@Module({ imports: [InstallKeysModule], controllers: [InstallKeysController] })
export class InstallKeysApiModule {}
