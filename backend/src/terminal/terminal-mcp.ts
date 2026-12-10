import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * OS5 (2026-12-10): the terminal's Claude Code and Codex reach this install's MCP server without a sign-in, so they
 * can take screenshots, run the checks, read records and publish like a connected app. The api issues a token for
 * the owner's "Terminal" connection (listed in Connected apps) each time a terminal starts and writes it to the
 * terminal's HOME; the tools read it from there:
 * - Claude Code: `.mcp.json` in the project folder, its header from `headersHelper` (read on every connect, so a new
 *   token is used without restarting Claude), allowed in `.claude/settings.local.json`.
 * - Codex: `~/.codex/config.toml`, the token from `ORNGPAGES_MCP_TOKEN`, which the login shell exports.
 * Only with the terminal's own HOME (Docker), never in a developer's real home.
 */
export const MCP_SERVER_NAME = 'orngpages';
/** The client row the Terminal's connection belongs to (not an OAuth client: it never signs in). */
export const TERMINAL_CLIENT_ID = 'orngpages-terminal';
/** A token lasts this long; every terminal start writes a new one. */
export const TERMINAL_TOKEN_TTL_MS = 30 * 86_400_000;

/** Where the token and its header helper live, in the terminal's HOME. */
export function mcpPaths(home: string) {
  const dir = join(home, '.orngpages');
  return {
    dir,
    token: join(dir, 'mcp-token'),
    headersHelper: join(dir, 'mcp-headers.sh'),
    codexConfig: join(home, '.codex', 'config.toml'),
  };
}

/** Prints the Authorization header as JSON, as Claude Code's `headersHelper` expects. */
export function headersHelperScript(tokenFile: string): string {
  return [
    '#!/bin/sh',
    "# Written by the terminal on each start: the header for this install's MCP server.",
    `printf '{"Authorization":"Bearer %s"}\\n' "$(cat '${tokenFile}')"`,
    '',
  ].join('\n');
}

export function mcpJson(url: string, headersHelper: string): string {
  return `${JSON.stringify(
    { mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url, headersHelper } } },
    null,
    2,
  )}\n`;
}

/** `.claude/settings.local.json` with our server allowed, keeping whatever else is there. */
export function withServerAllowed(existing: string | null): string {
  let settings: Record<string, unknown> = {};
  try {
    const parsed: unknown = existing ? JSON.parse(existing) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      settings = parsed as Record<string, unknown>;
    }
  } catch {
    // An unreadable file is replaced by ours.
  }
  const allowed = Array.isArray(settings.enabledMcpjsonServers)
    ? (settings.enabledMcpjsonServers as unknown[]).filter((name) => typeof name === 'string')
    : [];
  if (!allowed.includes(MCP_SERVER_NAME)) allowed.push(MCP_SERVER_NAME);
  return `${JSON.stringify({ ...settings, enabledMcpjsonServers: allowed }, null, 2)}\n`;
}

/** Codex's config with our server added, or unchanged when the owner already has one by that name. */
export function withCodexServer(existing: string | null, url: string): string | null {
  const current = existing ?? '';
  if (new RegExp(`^\\[mcp_servers\\.${MCP_SERVER_NAME}\\]`, 'm').test(current)) return null;
  const section = [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `url = "${url}"`,
    'bearer_token_env_var = "ORNGPAGES_MCP_TOKEN"',
    '',
  ].join('\n');
  const separator =
    current === '' || current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
  return `${current}${separator}${section}`;
}

async function readOrNull(path: string): Promise<string | null> {
  return readFile(path, 'utf8').catch(() => null);
}

/** Writes the token and the tools' settings: the HOME's on every start, the folder's for this project. */
export async function writeTerminalMcp(input: {
  home: string;
  folder: string;
  url: string;
  token: string;
}): Promise<void> {
  const paths = mcpPaths(input.home);
  await mkdir(paths.dir, { recursive: true, mode: 0o700 });
  await writeFile(paths.token, `${input.token}\n`, { mode: 0o600 });
  await chmod(paths.token, 0o600);
  await writeFile(paths.headersHelper, headersHelperScript(paths.token), { mode: 0o700 });
  await chmod(paths.headersHelper, 0o700);

  await writeFile(join(input.folder, '.mcp.json'), mcpJson(input.url, paths.headersHelper), 'utf8');
  const settingsFile = join(input.folder, '.claude', 'settings.local.json');
  await mkdir(join(input.folder, '.claude'), { recursive: true });
  await writeFile(settingsFile, withServerAllowed(await readOrNull(settingsFile)), 'utf8');

  const codex = withCodexServer(await readOrNull(paths.codexConfig), input.url);
  if (codex !== null) {
    await mkdir(join(input.home, '.codex'), { recursive: true });
    await writeFile(paths.codexConfig, codex, 'utf8');
  }
}
