import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectLogAttachmentEntity, ProjectLogEntryEntity } from '../database/entities';
import { LogAttachmentsService } from './log-attachments.service';
import { ProjectLogService } from './project-log.service';

/**
 * MCP-FIRST-PLAN MF4: the project's shared log, for the MCP tools, the dashboard, moves and the data export.
 * YOUR-AI-PLAN YA1.2: with the files attached to the owner's messages.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([ProjectLogEntryEntity, ProjectLogAttachmentEntity])],
  providers: [ProjectLogService, LogAttachmentsService],
  exports: [ProjectLogService, LogAttachmentsService],
})
export class ProjectLogModule {}
