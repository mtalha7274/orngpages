import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminAuditModule } from '../admin/admin-audit.module';
import { AgentStoreModule } from '../agent/agent-store.module';
import { AssetsModule } from '../assets/assets.module';
import { DetailsService } from '../agent/details/details.service';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ProjectEntity } from '../database/entities';
import { SiteSecretsModule } from '../secrets/site-secrets.module';
import { ProjectLogController } from './project-log.controller';

/** MCP-FIRST-PLAN MF4.6: the log panel's routes (api process only). Card answers reuse the chat's details form. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    AgentStoreModule,
    SiteSecretsModule,
    AdminAuditModule,
    AssetsModule,
  ],
  controllers: [ProjectLogController],
  providers: [ProjectAccessGuard, DetailsService],
})
export class ProjectLogApiModule {}
