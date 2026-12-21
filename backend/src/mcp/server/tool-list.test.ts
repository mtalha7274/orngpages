import { mcpServerName } from '@repo/shared/mcp';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { McpBackendTools } from './backend.tools';
import { McpBusinessTools } from './business.tools';
import { McpDataTools } from './data.tools';
import { McpFindTools } from './find.tools';
import { McpLogTools } from './log.tools';
import {
  INSTRUCTIONS,
  MAX_TOOL_LIST_BYTES,
  MAX_TOOL_LIST_BYTES_WITH_BACKEND,
  TOOL_ORDER,
} from './mcp-server.factory';
import { McpProjectTools } from './project.tools';
import { McpReadTools } from './read.tools';
import { McpSiteTools } from './site.tools';
import type { McpToolDef } from './tool-kit';
import { McpWriteTools } from './write.tools';

/** Every tool class with stand-in services: building the definitions calls none of them. */
function allTools(): McpToolDef[] {
  const none = {} as never;
  return [
    new McpReadTools(none, none, none, none, none, none, none, none, none),
    new McpWriteTools(none, none, none, none, none, none, none, none, none, none),
    new McpProjectTools(none, none, none, none),
    new McpSiteTools(none, none, none, none, none, none, none, none, none, none, none, none, none),
    new McpDataTools(none, none, none, none, none),
    new McpBusinessTools(none, none, none, none, none, none),
    new McpFindTools(none, none, none, none),
    new McpBackendTools(none, none, none, none, none, none, none, none, none, none),
    new McpLogTools(none, none, none, none, none, none, none, none, none, none),
  ].flatMap((tools) => tools.defs());
}

/** Roughly what `tools/list` sends for a tool (the SDK's JSON Schema of its input and output). */
function listed(def: McpToolDef) {
  return {
    name: def.name,
    title: def.title,
    description: def.description,
    inputSchema: z.toJSONSchema(def.input, { io: 'input', unrepresentable: 'any' }),
    outputSchema: z.toJSONSchema(def.output, { io: 'output', unrepresentable: 'any' }),
    annotations: def.annotations,
    _meta: { securitySchemes: [{ type: 'oauth2', scopes: [def.scope] }] },
  };
}

describe('the tool list (MCP-FIRST-PLAN MF6.8)', () => {
  const tools = allTools();

  it('has every tool once, each in the fixed order', () => {
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.toSorted()).toEqual([...TOOL_ORDER].toSorted());
  });

  it("needs a right on a shared project for every tool with one (TEAMS-PLAN TM1.2), as the dashboard's", () => {
    const rights = Object.fromEntries(tools.map((tool) => [tool.name, tool.right]));
    // Reading or changing the code needs `code`; customers' data, publishing and the domain their switches.
    expect(rights).toMatchObject({
      read_files: 'code',
      write_file: 'code',
      apply_changes: 'code',
      undo: 'code',
      publish_project: 'publish',
      connect_domain: 'domains',
      list_contacts: 'customers',
      query_database: 'customers',
      get_backend_logs: 'customers',
      change_database: 'code',
      use_project_data: 'owner',
      update_project: 'owner',
      create_project: null,
      list_projects: null,
    });
    expect(tools.filter((tool) => tool.right === undefined)).toEqual([]);
    expect(rights).toMatchSnapshot();
  });

  it('keeps each description under 300 characters, ending in a full stop (MC11.8)', () => {
    for (const tool of tools) {
      expect([tool.name, tool.description.length <= 300, tool.description.endsWith('.')]).toEqual([
        tool.name,
        true,
        true,
      ]);
    }
  });

  it('stays under its budget as a whole', () => {
    // MF6.8: 64 KB, about 16,000 tokens (Claude Code warns past 25,000). 40 KB, the first estimate, can't hold the
    // planned tools with typed outputs: the 16 tools before MF6 were already 28 KB. Measured 51.5 KB with MF6's.
    const bytes = (some: McpToolDef[]) => JSON.stringify(some.map(listed)).length;
    expect(bytes(tools.filter((tool) => !tool.feature))).toBeLessThan(MAX_TOOL_LIST_BYTES);
    // EXTERNAL-BACKEND-PLAN: seven more for accounts with Supabase, measured 69.5 KB in all.
    expect(bytes(tools)).toBeLessThan(MAX_TOOL_LIST_BYTES_WITH_BACKEND);
  });

  it('says only what each tool does: no other tool named, no instructions to the model (MC14.4)', () => {
    // Claude's directory review rejects descriptions that point the model at other tools or tell it how to behave.
    // How the tools fit together lives in the server's instructions instead.
    // `undo` is also a plain word ("the owner can undo it"), so only the snake_case names count as references.
    const names = tools.map((tool) => tool.name).filter((name) => name.includes('_'));
    const steering =
      /\b(start here|(use|call) it (before|after|when)|read the guide|never|always|only when|instead|poll)\b/i;
    for (const tool of tools) {
      const others = names.filter((name) => name !== tool.name && tool.description.includes(name));
      expect([tool.name, others, steering.exec(tool.description)?.[0] ?? null]).toEqual([
        tool.name,
        [],
        null,
      ]);
    }
  });

  it('marks every write that replaces something as destructive (MC11.Q3)', () => {
    const destructive = tools
      .filter((tool) => tool.annotations.destructiveHint)
      .map((tool) => tool.name);
    expect(destructive).toEqual(expect.arrayContaining(['publish_project', 'use_project_data']));
    expect(destructive).not.toContain('create_project');
  });

  it('passes the directories\' checks: names, explicit hints, no upsell, no "MCP" in our name (MC14 18.3)', () => {
    const upsell = /\b(upgrad\w*|billing|top up|price|pricing|buy|subscribe|credits?)\b/i;
    for (const tool of tools) {
      const { readOnlyHint, destructiveHint, openWorldHint } = tool.annotations;
      expect([
        tool.name,
        tool.name.length <= 64,
        Boolean(tool.title),
        [readOnlyHint, destructiveHint, openWorldHint].every((hint) => typeof hint === 'boolean'),
        upsell.exec(tool.description)?.[0] ?? null,
      ]).toEqual([tool.name, true, true, true, null]);
    }
    expect([mcpServerName(true), mcpServerName(false)].join(' ')).not.toMatch(/mcp|plugin/i);
  });

  it('declares what every write changes, and nothing for reads (MF5.2)', () => {
    for (const tool of tools) {
      expect([tool.name, tool.effects.length > 0]).toEqual([
        tool.name,
        !tool.annotations.readOnlyHint,
      ]);
    }
  });

  it("asks contacts:read only for what visitors sent: leads, and rows of an owner's Supabase (MF6.6)", () => {
    expect(tools.filter((tool) => tool.scope === 'contacts:read').map((tool) => tool.name)).toEqual(
      ['query_database', 'list_contacts'].toSorted(
        (a, b) => tools.findIndex((t) => t.name === a) - tools.findIndex((t) => t.name === b),
      ),
    );
  });

  it('hides the Supabase tools behind their feature', () => {
    expect(tools.filter((tool) => tool.feature).map((tool) => tool.name)).toEqual([
      'get_backend',
      'change_database',
      'query_database',
      'deploy_function',
      'get_backend_logs',
      'set_up_sign_in',
      'add_owner_steps',
    ]);
  });

  it("takes no secrets and never asks for the owner's words (OpenAI's app review, 2026-12-10: 4.2b-c, 6.2a, 6.4)", () => {
    const names = tools.map((tool) => tool.name);
    expect(names).not.toContain('request_secret');
    for (const tool of tools) {
      const fields = Object.keys(
        z.toJSONSchema(tool.input, { io: 'input', unrepresentable: 'any' }).properties ?? {},
      );
      const asks = fields.filter((field) =>
        /secret|password|api_?key|token|credential/i.test(field),
      );
      expect([tool.name, asks]).toEqual([tool.name, []]);
    }
    const post = tools.find((tool) => tool.name === 'post_message')!;
    expect(
      post.input.safeParse({ projectId: crypto.randomUUID(), kind: 'request', text: 'x' }).success,
    ).toBe(false);
    // Hints may suggest; no step is required before another, and nothing asks for keys or verbatim words.
    expect(INSTRUCTIONS).not.toMatch(
      /request_secret|kind "request"|as they wrote them|\bStart with\b|\bfirst post\b/i,
    );
    expect(INSTRUCTIONS).toContain('Secrets page');
  });
});
