import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { z } from 'zod';
import type { LlmToolDef } from '../../ai/types';
import { AGENT_TOOL_METADATA, AGENT_TOOL_SOURCE_METADATA } from './agent-tool.decorator';
import type { AgentTool } from './agent-tool.interface';

function toJsonSchema(tool: AgentTool): Record<string, unknown> {
  // `io: 'input'` because this describes what the *model* sends, before any zod `.transform()` runs (e.g. a
  // hex color's lowercasing in `ThemePatchSchema`) — and `unrepresentable: 'any'` so a transform site (which
  // has no JSON Schema equivalent) degrades to an unconstrained field instead of throwing at startup.
  const schema = z.toJSONSchema(tool.input, {
    target: 'draft-7',
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  // `$schema` is meta-noise providers don't expect on a function's `parameters` object.
  const { $schema: _drop, ...rest } = schema;
  return rest;
}

/**
 * Discovers every `@AgentTool()` provider (B9.2.3) and builds the OpenAI-format tool list once, at startup.
 * The list is sorted by name — deterministic regardless of Nest's module registration order — so it's
 * byte-identical across turns and processes, which matters for prompt-cache hit rates (B9.2.4): the tool
 * list is the very first thing in the cached prefix, so any reordering would invalidate it for everyone.
 */
@Injectable()
export class ToolRegistry implements OnModuleInit {
  private tools: AgentTool[] = [];
  private defs: LlmToolDef[] = [];

  constructor(private readonly discovery: DiscoveryService) {}

  onModuleInit(): void {
    const providers = this.discovery.getProviders();
    const marked = (metadata: symbol): unknown[] =>
      providers
        .filter(
          (wrapper) =>
            wrapper.metatype &&
            Reflect.getMetadata(metadata, wrapper.metatype) === true &&
            wrapper.instance,
        )
        .map((wrapper) => wrapper.instance as unknown);
    const found = [
      ...(marked(AGENT_TOOL_METADATA) as AgentTool[]),
      ...(marked(AGENT_TOOL_SOURCE_METADATA) as { tools(): AgentTool[] }[]).flatMap((source) =>
        source.tools(),
      ),
    ];

    const byName = new Map(found.map((tool) => [tool.name, tool]));
    if (byName.size !== found.length) {
      throw new Error('Duplicate agent tool name registered');
    }

    this.tools = found.toSorted((a, b) => a.name.localeCompare(b.name));
    this.defs = this.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: toJsonSchema(tool),
    }));
  }

  list(): readonly AgentTool[] {
    return this.tools;
  }

  toolDefinitions(): LlmToolDef[] {
    return this.defs;
  }

  get(name: string): AgentTool | undefined {
    return this.tools.find((tool) => tool.name === name);
  }
}
