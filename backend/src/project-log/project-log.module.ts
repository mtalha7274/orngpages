import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectLogEntryEntity } from '../database/entities';
import { ProjectLogService } from './project-log.service';

/** MCP-FIRST-PLAN MF4: the project's shared log, for the MCP tools, the dashboard, moves and the data export. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([ProjectLogEntryEntity])],
  providers: [ProjectLogService],
  exports: [ProjectLogService],
})
export class ProjectLogModule {}
