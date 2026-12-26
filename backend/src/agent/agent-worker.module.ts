import { AppDbModule } from '../apps/app-db.module';
import { AppSeedModule } from '../apps/seed/app-seed.module';
import { AppScreensService } from '../apps/app-screens.service';
import { AppProbeModule } from '../apps/probe/app-probe.module';
import { StoreJourneyService } from '../apps/store/store-journey.service';
import { FeatureIntentModule } from '../apps/feature-intent.module';
import { ProjectCapabilitiesModule } from '../apps/capabilities/project-capabilities.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AssetsModule } from '../assets/assets.module';
import { ChatToolsModule } from '../chat/chat-tools.module';
import { CodeModule } from '../code/code.module';
import { SupabaseModule } from '../integrations/supabase/supabase.module';
import { PublishingModule } from '../publishing/publishing.module';
import { EntitlementModule } from '../plans/entitlement.module';
import {
  AssetEntity,
  ChangeSetEntity,
  CodeVersionEntity,
  PageSectionEntity,
  ProjectEntity,
  ProjectFileEntity,
  UserEntity,
} from '../database/entities';
import { AgentStoreModule } from './agent-store.module';
import { AgentContextBuilder } from './context/context-builder';
import { CompactionService } from './context/compaction.service';
import { ManualCompaction } from './context/manual-compaction';
import { AgentRunner } from './runner/agent-runner';
import { RUN_STAGES } from './runner/stages';
import { AgentRunProcessor } from './runs/run.processor';
import { RunHolds } from './runs/run-holds';
import { RunWatchdogService } from './runs/run-watchdog.service';
import { SessionTitleService } from './sessions/session-title.service';

/** Worker-process side of the agent harness (AGENT-PLAN A5): consumes the `agent` queue and executes runs,
 * tools included. Never imported by the api process. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectEntity,
      PageSectionEntity,
      AssetEntity,
      ChangeSetEntity,
      CodeVersionEntity,
      ProjectFileEntity,
      // TEAMS-PLAN TM4: the owner's name on a member's out-of-credits card.
      UserEntity,
    ]),
    AiModule,
    // BUILDER-QUALITY-PLAN BQ4.4: a design pack's photo slots are filled from the stock photo search.
    AssetsModule,
    AgentStoreModule,
    ChatToolsModule,
    CodeModule,
    AppDbModule,
    // J4: the agent's writes load the app's sample data; the first build waits for it.
    AppSeedModule,
    // The interaction probe: the app's forms and buttons pressed after a build (the finish pass).
    AppProbeModule,
    FeatureIntentModule,
    ProjectCapabilitiesModule,
    // EB9.4: a project's own Supabase, asked for and made before the agent builds on it.
    SupabaseModule,
    // K4: "Set up and publish" publishes once the app is made real (already in the worker through ChatToolsModule).
    PublishingModule,
    EntitlementModule,
  ],
  providers: [
    AgentContextBuilder,
    CompactionService,
    ManualCompaction,
    SessionTitleService,
    ...RUN_STAGES,
    // BUILDER-QUALITY-PLAN BQ6.1: app screens, signed in, for the visual review.
    AppScreensService,
    StoreJourneyService,
    AgentRunner,
    RunHolds,
    RunWatchdogService,
    AgentRunProcessor,
  ],
})
export class AgentWorkerModule {}
