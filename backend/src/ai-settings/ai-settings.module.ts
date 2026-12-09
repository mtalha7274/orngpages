import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformSettingEntity } from '../database/entities';
import { RedisModule } from '../redis/redis.module';
import { AiSettingsService } from './ai-settings.service';

/**
 * AI-SETTINGS-PLAN AM1: the admin's AI values, laid over the env in every process that makes model calls or reads AI
 * limits (api, worker, sites). Not the apps process: it reads no AI settings, and its database login (the app role)
 * can't read platform_settings. Global so the admin controller can reach the service.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([PlatformSettingEntity]), RedisModule],
  providers: [AiSettingsService],
  exports: [AiSettingsService],
})
export class AiSettingsModule {}
