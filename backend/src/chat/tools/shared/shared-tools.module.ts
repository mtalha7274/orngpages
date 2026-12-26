import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity } from '../../../database/entities';
import { SupabaseModule } from '../../../integrations/supabase/supabase.module';
import { McpRateLimiter } from '../../../mcp/mcp-rate-limiter';
import { McpBackendTools } from '../../../mcp/server/backend.tools';
import { McpProjectAccess } from '../../../mcp/server/project-access';
import { BackendChatTools } from './backend-chat.tools';
import { SharedToolRunner } from './shared-tool-runner';

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: the MCP server's tools our own chat has too, in the worker. Only the definitions and what
 * they need: no route, no connection and no OAuth of the MCP server comes with them, so it works with MCP off.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectEntity]), SupabaseModule],
  providers: [
    McpRateLimiter,
    McpProjectAccess,
    McpBackendTools,
    SharedToolRunner,
    BackendChatTools,
  ],
  exports: [BackendChatTools],
})
export class SharedToolsModule {}
