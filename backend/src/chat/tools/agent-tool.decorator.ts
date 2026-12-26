import { SetMetadata } from '@nestjs/common';

export const AGENT_TOOL_METADATA = Symbol('AGENT_TOOL_METADATA');

/** Marks a Nest provider as an AI tool so `ToolRegistry` (B9.2.3) discovers it via `DiscoveryService`.
 * The provider must also implement `AgentTool` and be registered in `ChatModule`'s `providers`. */
export const AgentTool = (): ClassDecorator => SetMetadata(AGENT_TOOL_METADATA, true);

export const AGENT_TOOL_SOURCE_METADATA = Symbol('AGENT_TOOL_SOURCE_METADATA');

/** EXTERNAL-BACKEND-PLAN EB9.1: a provider with several tools at once (`tools()`), made from the MCP server's own. */
export const AgentToolSource = (): ClassDecorator => SetMetadata(AGENT_TOOL_SOURCE_METADATA, true);
