import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  headersHelperScript,
  mcpJson,
  withCodexServer,
  withServerAllowed,
  writeTerminalMcp,
} from './terminal-mcp';

const URL = 'http://127.0.0.1:3000/mcp';

describe('terminal MCP settings', () => {
  it('points Claude Code at this install with a header helper', () => {
    expect(JSON.parse(mcpJson(URL, '/h/.orngpages/mcp-headers.sh'))).toEqual({
      mcpServers: {
        orngpages: { type: 'http', url: URL, headersHelper: '/h/.orngpages/mcp-headers.sh' },
      },
    });
    expect(headersHelperScript('/h/.orngpages/mcp-token')).toContain(
      `printf '{"Authorization":"Bearer %s"}\\n' "$(cat '/h/.orngpages/mcp-token')"`,
    );
  });

  it("allows the server in Claude's local settings, keeping the owner's", () => {
    expect(JSON.parse(withServerAllowed(null))).toEqual({ enabledMcpjsonServers: ['orngpages'] });
    expect(
      JSON.parse(withServerAllowed('{"model":"opus","enabledMcpjsonServers":["other"]}')),
    ).toEqual({ model: 'opus', enabledMcpjsonServers: ['other', 'orngpages'] });
    expect(JSON.parse(withServerAllowed('not json'))).toEqual({
      enabledMcpjsonServers: ['orngpages'],
    });
  });

  it("adds the server to Codex's config once, never over the owner's own", () => {
    const added = withCodexServer('model = "gpt-5"\n', URL);
    expect(added).toBe(
      `model = "gpt-5"\n\n[mcp_servers.orngpages]\nurl = "${URL}"\nbearer_token_env_var = "ORNGPAGES_MCP_TOKEN"\n`,
    );
    expect(withCodexServer(added, URL)).toBeNull();
    expect(withCodexServer(null, URL)).toMatch(/^\[mcp_servers\.orngpages\]/);
  });
});

describe('writeTerminalMcp', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'terminal-mcp-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes the token privately and the settings into the folder and HOME', async () => {
    const home = join(root, 'home');
    const folder = join(root, 'projects', 'petal-field');
    await mkdir(folder, { recursive: true });
    await writeTerminalMcp({ home, folder, url: URL, token: 'mcp_at_one' });
    await writeTerminalMcp({ home, folder, url: URL, token: 'mcp_at_two' });

    expect(await readFile(join(home, '.orngpages', 'mcp-token'), 'utf8')).toBe('mcp_at_two\n');
    expect((await stat(join(home, '.orngpages', 'mcp-token'))).mode & 0o777).toBe(0o600);
    expect(
      JSON.parse(await readFile(join(folder, '.mcp.json'), 'utf8')).mcpServers.orngpages.url,
    ).toBe(URL);
    expect(
      JSON.parse(await readFile(join(folder, '.claude', 'settings.local.json'), 'utf8')),
    ).toEqual({ enabledMcpjsonServers: ['orngpages'] });
    const codex = await readFile(join(home, '.codex', 'config.toml'), 'utf8');
    expect(codex.match(/\[mcp_servers\.orngpages\]/g)).toHaveLength(1);
  });

  it("leaves the owner's own Codex server alone", async () => {
    const home = join(root, 'home');
    await mkdir(join(home, '.codex'), { recursive: true });
    const own = '[mcp_servers.orngpages]\nurl = "http://elsewhere/mcp"\n';
    await writeFile(join(home, '.codex', 'config.toml'), own);
    await writeTerminalMcp({ home, folder: root, url: URL, token: 'mcp_at_x' });
    expect(await readFile(join(home, '.codex', 'config.toml'), 'utf8')).toBe(own);
  });
});
