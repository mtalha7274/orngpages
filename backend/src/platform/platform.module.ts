import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformSettingEntity, UserEntity } from '../database/entities';
import { SignupGate } from '../auth/signup-gate';
import { RedisModule } from '../redis/redis.module';
import { BuilderChatPolicy } from './builder-chat.policy';
import { BuiltInBackendPolicy } from './built-in-backend.policy';
import { PlatformController } from './platform.controller';
import { PlatformSettingsService } from './platform-settings.service';

/**
 * MCP-FIRST-PLAN MF1: site-wide settings and the builder chat policy. `@Global()` like `EventsModule`, since the chat,
 * runs, projects, auth and the MCP server all ask it, in the api and the worker.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([PlatformSettingEntity, UserEntity]), RedisModule],
  controllers: [PlatformController],
  // OPEN-SOURCE-PLAN OS1.1: `SignupGate` for auth (sign-up, Google) and the status below.
  providers: [PlatformSettingsService, BuilderChatPolicy, BuiltInBackendPolicy, SignupGate],
  exports: [PlatformSettingsService, BuilderChatPolicy, BuiltInBackendPolicy, SignupGate],
})
export class PlatformModule {}
