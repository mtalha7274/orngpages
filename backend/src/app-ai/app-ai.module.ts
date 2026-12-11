import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AppDbModule } from '../apps/app-db.module';
import { GeneralAppsModule } from '../apps/runtime/general-apps.module';
import { AiKeyEntity, ProjectEntity } from '../database/entities';
import { RedisModule } from '../redis/redis.module';
import { AiKeysService } from './ai-keys.service';
import { AppAiOpenAiController } from './app-ai-openai.controller';
import { AppAiOwnerController } from './app-ai-owner.controller';
import { AppAiSiteController } from './app-ai-site.controller';
import { AppAiService } from './app-ai.service';

/**
 * AI-KEYS-PLAN: AI in owners' apps and their AI keys, in the api process only (it has the model and credits). One
 * registration in `app.module.ts`. Three doors: the site's (`/_api/v1/ai/:task`), the OpenAI-compatible one
 * (`/api/v1/ai/chat/completions`) and the owner's tab (`/api/v1/projects/:id/ai`).
 */
@Module({
  imports: [
    // ProjectEntity: the owner tab's `ProjectAccessGuard`.
    TypeOrmModule.forFeature([AiKeyEntity, ProjectEntity]),
    AiModule,
    RedisModule,
    // The site guard (`RuntimeSiteGuard`) is built here too: it needs the app database.
    AppDbModule,
    GeneralAppsModule,
  ],
  providers: [AiKeysService, AppAiService],
  controllers: [AppAiSiteController, AppAiOpenAiController, AppAiOwnerController],
  exports: [AiKeysService],
})
export class AppAiModule {}
