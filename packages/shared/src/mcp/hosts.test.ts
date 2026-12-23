import { describe, expect, it } from 'vitest';
import {
  isMcpHostId,
  MCP_HOST_IDS,
  MCP_HOSTS,
  mcpHost,
  mcpHostSteps,
  mcpReadyPrompt,
  mcpServerName,
} from './hosts';

const ADDRESS = 'https://orngpages.com/mcp';

describe('the connect steps for each app (MCP-FIRST-PLAN MF3.1)', () => {
  it('has every app once, in order: three cards, then the other apps', () => {
    expect(MCP_HOSTS.map((host) => host.id)).toEqual([...MCP_HOST_IDS]);
    expect(MCP_HOSTS.filter((host) => host.group === 'card').map((host) => host.id)).toEqual([
      'claude',
      'chatgpt',
      'gemini',
    ]);
  });

  it('every card is complete: a name, a tagline, plans, steps, and our address to copy', () => {
    for (const host of MCP_HOSTS) {
      expect(
        [host.id, host.name.length, host.tagline.length, host.plans.length].map(Boolean),
      ).toEqual([true, true, true, true]);
      expect(host.steps.length).toBeGreaterThan(0);
      const steps = mcpHostSteps(host, ADDRESS);
      expect([host.id, steps.some((step) => step.copy?.includes(ADDRESS))]).toEqual([
        host.id,
        true,
      ]);
      for (const step of steps) {
        expect(step.title.length).toBeGreaterThan(0);
        expect(step.text).not.toContain('{url}');
        expect(step.copy ?? '').not.toContain('{url}');
        if (step.href) expect(step.href).toMatch(/^https:\/\//);
      }
    }
  });

  it('warns up front where an app cannot make changes, and suggests Claude (MF3.5)', () => {
    for (const host of MCP_HOSTS.filter((candidate) => !candidate.changesOnEveryPlan)) {
      expect([host.id, host.limits?.includes('Claude works on every plan')]).toEqual([
        host.id,
        true,
      ]);
    }
    expect(mcpHost('chatgpt')).toMatchObject({ limits: null, changesOnEveryPlan: true });
    expect(mcpHost('gemini').limits).toContain('US');
    expect(mcpHost('claude').changesOnEveryPlan).toBe(true);
  });

  it('the guide ends where the owner signs in: only later steps come after it', () => {
    for (const host of MCP_HOSTS) {
      const guided = host.steps.filter((step) => !step.afterConnecting);
      expect([host.id, guided.at(-1)?.view.kind]).toEqual([host.id, 'approve']);
      expect(guided).toEqual(host.steps.slice(0, guided.length));
    }
  });

  it('owner copy has no em dashes', () => {
    expect(JSON.stringify(MCP_HOSTS)).not.toContain('—');
  });

  it('knows its ids and makes the ready prompt', () => {
    expect(isMcpHostId('gemini')).toBe(true);
    expect(isMcpHostId('other')).toBe(false);
    expect(mcpReadyPrompt('Pool Pros')).toMatch(
      /project "Pool Pros" and build it\. Start with get_handoff\.$/,
    );
  });

  it('names the server orngpages in production and orngpages-dev elsewhere', () => {
    const live = mcpHostSteps(mcpHost('claude-code'), ADDRESS);
    expect(live[0]!.copy).toBe(`claude mcp add --transport http orngpages ${ADDRESS}`);
    const dev = MCP_HOSTS.flatMap((host) => mcpHostSteps(host, 'http://localhost:5180/mcp', false));
    expect(dev.find((step) => step.copy?.startsWith('claude mcp add'))?.copy).toBe(
      'claude mcp add --transport http orngpages-dev http://localhost:5180/mcp',
    );
    expect(mcpHostSteps(mcpHost('chatgpt'), ADDRESS)[1]!.text).toContain('name it OrngPages');
    expect(mcpHostSteps(mcpHost('chatgpt'), ADDRESS, false)[1]!.text).toContain(
      'name it orngpages-dev',
    );
    for (const step of dev) {
      expect(`${step.title} ${step.text} ${step.name ?? ''} ${step.copy ?? ''}`).not.toMatch(
        /\{(url|name|title)\}|\borngpages(?!-dev)\b/,
      );
    }
    expect(mcpServerName(true)).toBe('orngpages');
    expect(mcpServerName(false)).toBe('orngpages-dev');
  });
});
