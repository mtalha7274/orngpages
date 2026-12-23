import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { McpAuditEntry, McpAuditService } from '../mcp-audit.service';
import type { McpRateLimiter } from '../mcp-rate-limiter';
import type { McpAuth } from '../oauth/oauth.service';
import { kitReferenceTopic } from './instructions';
import { backendInstructions } from './mcp-server.factory';
import { McpScopeError, McpToolError } from './mcp-error';
import { mcpPathRefusal } from './paths';
import type { ServerEvent } from '@repo/shared';
import type { OwnerHint } from '@repo/shared/mcp';
import type { McpLogHook } from './log-bridge';
import {
  addOwnerHint,
  defineTool,
  effectEvents,
  type McpEventSink,
  READ_ONLY,
  runTool,
} from './tool-kit';

describe('MCP paths (MCP-SERVER-PLAN 6.1)', () => {
  it.each([
    'site.json',
    'src/sections/Hero.tsx',
    'src/components/ui/button.tsx',
    'app/schema.json',
    'src/empty/.gitkeep',
  ])('accepts %s', (path) => expect(mcpPathRefusal(path)).toBeNull());

  it.each([
    '',
    '../x',
    'a/../../b',
    'src/./a.tsx',
    '/etc/passwd',
    'src\\a.tsx',
    '%2e%2e/x',
    'src//a.tsx',
    '.env',
    '.git/config',
    'src/.hidden/a.tsx',
    'src/a.tsx\u0000',
    'src/a​.tsx',
    'src/‮exe.tsx',
    'a'.repeat(301),
  ])('refuses %j', (path) => expect(mcpPathRefusal(path)).not.toBeNull());
});

const auth: McpAuth = {
  userId: 'u1',
  grantId: 'g1',
  clientName: 'Test',
  scopes: ['projects:read'],
  projectIds: ['p1'],
  stepUp: 'http',
};

function deps(waits: number[] = []) {
  const entries: McpAuditEntry[] = [];
  const limiter = { hit: () => Promise.resolve(waits.shift() ?? 0) } as unknown as McpRateLimiter;
  const audit = {
    record: (entry: McpAuditEntry) => {
      entries.push(entry);
      return Promise.resolve();
    },
  } as unknown as McpAuditService;
  return { entries, limiter, audit };
}

const echo = defineTool({
  name: 'echo',
  title: 'Echo',
  description: 'test',
  scope: 'projects:read',
  right: 'view',
  annotations: READ_ONLY,
  effects: [],
  input: z.object({ text: z.string() }),
  output: z.object({ text: z.string() }),
  run: (ctx, input) => {
    ctx.projectId = 'p1';
    ctx.ownerId = input.text === 'member' ? 'owner-9' : 'u1';
    if (input.text === 'boom') throw new Error(`internal detail ${input.text}`);
    if (input.text === 'busy') throw new McpToolError('PROJECT_BUSY', 'Busy.');
    if (input.text === 'visitors') {
      throw new McpScopeError('contacts:read', 'Live visitor data.', 'Ask the owner.');
    }
    return Promise.resolve({ text: input.text });
  },
});

describe('running a tool (MCP-SERVER-PLAN 5, 6.2, 6.4)', () => {
  it('answers with structured content and records only names, ids and the outcome', async () => {
    const d = deps();
    const secret = 'sk_live_51H_THIS_IS_FILE_CONTENT';
    const result = await runTool(echo, auth, { text: secret }, d);
    expect(result.structuredContent).toEqual({ text: secret });
    expect(d.entries).toEqual([
      expect.objectContaining({
        tool: 'echo',
        ok: true,
        errorCode: null,
        projectId: 'p1',
        grantId: 'g1',
      }),
    ]);
    expect(JSON.stringify(d.entries)).not.toContain(secret);
  });

  it('refuses a tool whose scope the connection lacks', async () => {
    const d = deps();
    const result = await runTool({ ...echo, scope: 'projects:write' }, auth, { text: 'x' }, d);
    expect(result.isError).toBe(true);
    expect(
      JSON.parse(result.content[0]!.type === 'text' ? result.content[0]!.text : ''),
    ).toMatchObject({
      error: { code: 'FORBIDDEN_SCOPE' },
    });
    expect(d.entries[0]).toMatchObject({ ok: false, errorCode: 'FORBIDDEN_SCOPE' });
  });

  it("steps up for the scope that is missing, not the tool's own (2026-12-15: Reconnect looped)", async () => {
    const asked: string[] = [];
    const challenge = (scope: string) => {
      asked.push(scope);
      return Promise.resolve(`Bearer scope="${scope}"`);
    };
    const d = deps();
    const result = await runTool(echo, auth, { text: 'visitors' }, { ...d, challenge });
    expect(asked).toEqual(['contacts:read']);
    expect(result['_meta']).toEqual({ 'mcp/www_authenticate': ['Bearer scope="contacts:read"'] });
    expect(d.entries[0]).toMatchObject({ ok: false, errorCode: 'FORBIDDEN_SCOPE' });
  });

  it('stops asking for a permission the owner left off this connection', async () => {
    const d = deps();
    const result = await runTool(
      echo,
      auth,
      { text: 'visitors' },
      { ...d, challenge: () => Promise.resolve(null) },
    );
    expect(result.isError).toBe(true);
    expect(result['_meta']).toBeUndefined();
    const body = JSON.parse(result.content[0]!.type === 'text' ? result.content[0]!.text : '');
    expect(body.error).toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    expect(body.error.hint).toContain('left "See what visitors sent you');
  });

  it("names the consent page's line when the connection lacks the tool's own permission", async () => {
    const result = await runTool({ ...echo, scope: 'contacts:read' }, auth, { text: 'hi' }, deps());
    const body = JSON.parse(result.content[0]!.type === 'text' ? result.content[0]!.text : '');
    expect(body.error.code).toBe('FORBIDDEN_SCOPE');
    expect(body.error.message).toContain("isn't allowed to: See what visitors sent you");
    expect(body.error.hint).toContain(
      'connects this app again from the builder and ticks "See what visitors',
    );
  });

  it("asks the account's allowance once the per-minute limits pass, and answers its refusal", async () => {
    const asked: string[] = [];
    const allowance = (userId: string) => {
      asked.push(userId);
      return Promise.reject(
        new McpToolError('RATE_LIMITED', 'Free accounts can make 300 requests an hour.'),
      );
    };
    const d = deps();
    const result = await runTool(echo, auth, { text: 'x' }, { ...d, allowance });
    expect(asked).toEqual([auth.userId]);
    expect(result.isError).toBe(true);
    expect(d.entries[0]).toMatchObject({ ok: false, errorCode: 'RATE_LIMITED' });
    // Refused by the per-minute limit first: the allowance isn't counted.
    asked.length = 0;
    await runTool(echo, auth, { text: 'x' }, { ...deps([30]), allowance });
    expect(asked).toEqual([]);
  });

  it('answers RATE_LIMITED with the wait', async () => {
    const d = deps([0, 30]);
    const result = await runTool(echo, auth, { text: 'x' }, d);
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining('"retryAfterSeconds":30'),
    });
  });

  it('turns our errors into tool errors and hides unknown ones', async () => {
    const busy = await runTool(echo, auth, { text: 'busy' }, deps());
    expect(busy.content[0]).toMatchObject({ text: expect.stringContaining('PROJECT_BUSY') });
    const d = deps();
    const boom = await runTool(echo, auth, { text: 'boom' }, d);
    expect(boom.isError).toBe(true);
    expect(JSON.stringify(boom)).not.toContain('internal detail');
    // MC12.7: it names what failed, gives a reference, and says a read is safe to retry.
    const text = boom.content[0]!.type === 'text' ? boom.content[0]!.text : '';
    expect(text).toMatch(/Echo failed on our side \(reference [0-9a-f]{8}\)/);
    expect(text).toContain('safe to try again');
    expect(text).not.toMatch(/Something went wrong/);
    expect(d.entries[0]).toMatchObject({ ok: false, errorCode: 'INTERNAL' });
  });

  it('tells a write tool to check the recent changes before retrying (MC12.7)', async () => {
    const write = {
      ...echo,
      annotations: { ...READ_ONLY, readOnlyHint: false, destructiveHint: true },
    };
    const boom = await runTool(write, auth, { text: 'boom' }, deps());
    const text = boom.content[0]!.type === 'text' ? boom.content[0]!.text : '';
    expect(text).toContain('recent changes before trying again');
  });

  it('checks input itself too', async () => {
    const result = await runTool(echo, auth, { text: 5 }, deps());
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('BAD_INPUT') });
  });
});

function sink() {
  const sent: [string, ServerEvent][] = [];
  const events: McpEventSink = {
    publish: (userId, event) => {
      sent.push([userId, event]);
      return Promise.resolve();
    },
    publishProject: (project, event) => {
      sent.push([`project:${project.userId}`, event]);
      return Promise.resolve();
    },
  };
  return { sent, events };
}
describe('live effects (MCP-FIRST-PLAN MF5)', () => {
  const writes = { ...echo, effects: ['code'] as const };

  it('maps effects to the list event and one project event', () => {
    expect(effectEvents([], 'p1')).toEqual([]);
    expect(effectEvents(['projects'], null)).toEqual([{ type: 'projects.changed' }]);
    expect(effectEvents(['code', 'publish'], 'p1')).toEqual([
      { type: 'project.changed', projectId: 'p1', parts: ['code', 'publish'] },
    ]);
    // No project resolved (refused early): nothing about a project.
    expect(effectEvents(['code'], null)).toEqual([]);
  });

  it("sends a successful call's effects to the owner, and nothing for a read or a failure", async () => {
    const { sent, events } = sink();
    await runTool(writes, auth, { text: 'hi' }, { ...deps(), events });
    expect(sent).toEqual([
      ['project:u1', { type: 'project.changed', projectId: 'p1', parts: ['code'] }],
    ]);
    await runTool(echo, auth, { text: 'hi' }, { ...deps(), events });
    await runTool(writes, auth, { text: 'busy' }, { ...deps(), events });
    await runTool(writes, auth, { text: 'boom' }, { ...deps(), events });
    expect(sent).toHaveLength(1);
  });

  it("sends a shared project's effects to its owner and members, the list to the account (TEAMS-PLAN TM1.2)", async () => {
    const { sent, events } = sink();
    await runTool(
      { ...echo, effects: ['code', 'projects'] as const },
      auth,
      { text: 'member' },
      { ...deps(), events },
    );
    expect(sent).toEqual([
      ['u1', { type: 'projects.changed' }],
      ['project:owner-9', { type: 'project.changed', projectId: 'p1', parts: ['code'] }],
    ]);
  });

  it('leaves the events to the service when it sends them itself', async () => {
    const { sent, events } = sink();
    await runTool(
      { ...writes, effectsSentByService: true },
      auth,
      { text: 'hi' },
      { ...deps(), events },
    );
    expect(sent).toEqual([]);
  });

  it("keeps the tool's answer when the event stream is down", async () => {
    const events: McpEventSink = {
      publish: () => Promise.reject(new Error('redis down')),
      publishProject: () => Promise.reject(new Error('redis down')),
    };
    const d = deps();
    const result = await runTool(writes, auth, { text: 'hi' }, { ...d, events });
    expect(result.isError).toBeUndefined();
    expect(d.entries[0]).toMatchObject({ ok: true });
  });
});

function logHook(answer: OwnerHint | null) {
  const calls: [string, string, unknown, boolean][] = [];
  const log: McpLogHook = {
    afterCall: (def, _auth, project, output, ok) => {
      calls.push([def.name, project.id, output, ok]);
      return Promise.resolve(answer);
    },
  };
  return { calls, log };
}

describe("the owner's hint on results (MCP-FIRST-PLAN MF4 5.4)", () => {
  const hint = { owner: { unread: 1, next: 'read them' } };

  it('adds the hint to the structured result (all some hosts show) and as a text block after it', async () => {
    const { calls, log } = logHook(hint);
    const result = await runTool(echo, auth, { text: 'hi' }, { ...deps(), log });
    expect(result.structuredContent).toEqual({ text: 'hi', ownerHint: hint });
    expect(result.content.map((part) => JSON.parse((part as { text: string }).text))).toEqual([
      { text: 'hi' },
      hint,
    ]);
    expect(calls).toEqual([['echo', 'p1', { text: 'hi' }, true]]);
  });

  it('tells a failed call too, in a text block of its own', async () => {
    const { calls, log } = logHook(hint);
    const result = await runTool(echo, auth, { text: 'busy' }, { ...deps(), log });
    expect(result.isError).toBe(true);
    expect(JSON.parse((result.content.at(-1) as { text: string }).text)).toEqual(hint);
    expect(calls[0]?.[3]).toBe(false);
  });

  it('leaves the result alone with nothing to say, or no project', async () => {
    const { log } = logHook(null);
    const quiet = await runTool(echo, auth, { text: 'hi' }, { ...deps(), log });
    expect(quiet.structuredContent).toEqual({ text: 'hi' });
    const noProject = { ...echo, run: () => Promise.resolve({ text: 'x' }) };
    const busy = logHook(hint);
    await runTool(noProject, auth, { text: 'x' }, { ...deps(), log: busy.log });
    expect(busy.calls).toEqual([]);
  });

  it('a screenshot keeps its image and gets the hint in both places', () => {
    const result = addOwnerHint(
      {
        content: [{ type: 'image', data: 'x', mimeType: 'image/png' }],
        structuredContent: { w: 1 },
      },
      hint,
    );
    expect(result.structuredContent).toEqual({ w: 1, ownerHint: hint });
    expect(result.content).toHaveLength(2);
  });
});

describe('what an AI hears about backends (EXTERNAL-BACKEND-PLAN EB8)', () => {
  const both = { supabase: true, builtIn: true };
  const supabaseOnly = { supabase: true, builtIn: false };
  const none = { supabase: false, builtIn: false };

  it('says nothing new to an account on our own backend', () => {
    expect(backendInstructions({ supabase: false, builtIn: true })).toBe('');
    expect(kitReferenceTopic('apps', { supabase: false, builtIn: true })).toBe(
      kitReferenceTopic('apps'),
    );
  });

  it('says first which projects the built-in topics are for, once there is Supabase', () => {
    for (const topic of ['guide', 'rules', 'apps'] as const) {
      expect(kitReferenceTopic(topic, both)).toMatch(/^> For projects on the built-in backend\./);
      expect(kitReferenceTopic(topic, supabaseOnly)).toMatch(
        /^> New projects on this account keep/,
      );
    }
    expect(kitReferenceTopic('supabase', both)).not.toMatch(/^>/);
  });

  it('never sends a new project to our own database while it is off', () => {
    expect(backendInstructions(both)).toContain('fine without it');
    expect(backendInstructions(supabaseOnly)).toContain('before you build that part');
    expect(backendInstructions(supabaseOnly)).toContain('Work on your own');
    expect(backendInstructions(none)).not.toContain('Supabase');
    // SD10: a second site on the same data is two projects on one Supabase project.
    expect(kitReferenceTopic('guide', both)).toContain('use_project_data');
    expect(kitReferenceTopic('guide', supabaseOnly)).not.toContain('use_project_data');
    expect(kitReferenceTopic('guide', supabaseOnly)).toContain('the same Supabase project');
    expect(kitReferenceTopic('supabase', both)).toContain('app/schema.json');
    expect(kitReferenceTopic('supabase', supabaseOnly)).not.toContain('app/schema.json');
  });
});

describe('the guide for outside AIs (MCP-FIRST-PLAN MF7.1)', () => {
  it('says plain CSS works next to Tailwind, how to restructure, and how to work with the owner', () => {
    const guide = kitReferenceTopic('guide');
    expect(guide).toContain('Tailwind classes and plain CSS both work, and can be mixed');
    expect(guide).toContain('restructure it as you like');
    expect(guide).toContain('no remote `@import` or `url()`');
    expect(guide).toContain('200 files, each up to 200 KB');
    for (const tool of ['get_handoff', 'post_message', 'ask_owner', 'write_handoff_note']) {
      expect([tool, guide.includes(tool)]).toEqual([tool, true]);
    }
    // OpenAI's app review (2026-12-10): no secret tool, and no copying the owner's words into the log.
    expect(guide).not.toContain('request_secret');
    expect(guide).not.toMatch(/kind "request"|as they wrote them/);
    expect(guide).toContain('Secrets page');
    expect(guide).not.toContain('Keep to what the project already uses');
    // MF4.14: the owner's messages and answers come in the hint; read_messages is back for the request typed at
    // sign-up, before any project existed (you, 2026-12-07).
    expect(guide).toContain('read_messages');
  });
});
