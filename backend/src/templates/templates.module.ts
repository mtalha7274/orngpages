import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CodeModule } from '../code/code.module';
import { AgentRunEntity, ProjectEntity, SiteTemplateEntity } from '../database/entities';
import { ProjectsModule } from '../projects/projects.module';
import { PublishingModule } from '../publishing/publishing.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { ProjectTemplateController, TemplatesController } from './templates.controller';
import { TemplateLibraryService } from './template-library.service';
import { TemplatesAccess } from './templates-access';
import { TemplatesService } from './templates.service';

/** Site templates (docs/TEMPLATES-PLAN.md): the owner gallery, starting a site from one, and the library the admin
 * dashboard uploads to. */
@Module({
  imports: [
    TypeOrmModule.forFeature([SiteTemplateEntity, ProjectEntity, AgentRunEntity]),
    AuthModule,
    CodeModule,
    ProjectsModule,
    PublishingModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }),
  ],
  controllers: [TemplatesController, ProjectTemplateController],
  providers: [TemplatesService, TemplateLibraryService, TemplatesAccess],
  exports: [TemplatesService, TemplateLibraryService],
})
export class TemplatesModule {}
