import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnalyticsQueryModule } from '../../../analytics/analytics-query.module';
import { AssetsModule } from '../../../assets/assets.module';
import { CodeModule } from '../../../code/code.module';
import { ContactsModule } from '../../../contacts/contacts.module';
import { ProjectEntity } from '../../../database/entities';
import { DomainsModule } from '../../../domains/domains.module';
import { SupabaseModule } from '../../../integrations/supabase/supabase.module';
import { McpRateLimiter } from '../../../mcp/mcp-rate-limiter';
import { McpBackendTools } from '../../../mcp/server/backend.tools';
import { McpBusinessTools } from '../../../mcp/server/business.tools';
import { McpFindTools } from '../../../mcp/server/find.tools';
import { McpProjectAccess } from '../../../mcp/server/project-access';
import { ProjectsModule } from '../../../projects/projects.module';
import { BackendChatTools } from './backend-chat.tools';
import { ProjectChatTools } from './project-chat.tools';
import { SharedToolRunner } from './shared-tool-runner';

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: the MCP server's tools our own chat has too, in the worker. Only the definitions and what
 * they need: no route, no connection and no OAuth of the MCP server comes with them, so it works with MCP off.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    SupabaseModule,
    // EB9.2: leads, images, the tab icon and the project's name.
    AnalyticsQueryModule,
    AssetsModule,
    CodeModule,
    ContactsModule,
    DomainsModule,
    ProjectsModule,
  ],
  providers: [
    McpRateLimiter,
    McpProjectAccess,
    McpBackendTools,
    McpBusinessTools,
    McpFindTools,
    SharedToolRunner,
    BackendChatTools,
    ProjectChatTools,
  ],
  exports: [BackendChatTools, ProjectChatTools],
})
export class SharedToolsModule {}
