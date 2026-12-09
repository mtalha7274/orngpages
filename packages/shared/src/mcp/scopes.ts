import { z } from 'zod';

/** MCP-SERVER-PLAN 4.2: what a connected app may do. None costs credits (`builder:chat` removed 2026-12-07). */
export const MCP_SCOPES = {
  'projects:read': {
    label: 'See your chosen projects: their pages, files, checks, previews and screenshots',
  },
  'projects:write': {
    label:
      'Change the files of your chosen projects (each change is saved in history and can be undone)',
  },
  'projects:publish': {
    label: 'Publish your chosen projects so they go live',
  },
  /** MCP-FIRST-PLAN MF6.6: visitors' names, emails and messages, so never ticked unless the owner ticks it. */
  'contacts:read': {
    label:
      'See what visitors sent you in your chosen projects: leads, form messages, and the records they add (bookings, sign-ups)',
  },
} as const;

export type McpScope = keyof typeof MCP_SCOPES;
export const MCP_SCOPE_IDS = Object.keys(MCP_SCOPES) as McpScope[];
export const McpScopeSchema = z.enum(MCP_SCOPE_IDS as [McpScope, ...McpScope[]]);

/**
 * MF6.6: scopes the consent page never ticks by itself, even when the app asks for them: contacts are visitors'
 * personal details. The owner ticks them.
 */
export const MCP_OPT_IN_SCOPES: readonly McpScope[] = ['contacts:read'];

/** The minimal set the protected resource metadata advertises; `contacts:read` is asked for by step-up. */
export const MCP_DEFAULT_SCOPES: readonly McpScope[] = [
  'projects:read',
  'projects:write',
  'projects:publish',
];

/** The scopes in a space-separated `scope` string we know, deduped, in our order. Unknown ones are dropped. */
export function parseMcpScopes(scope: string | null | undefined): McpScope[] {
  const asked = new Set((scope ?? '').split(/\s+/).filter(Boolean));
  return MCP_SCOPE_IDS.filter((id) => asked.has(id));
}
