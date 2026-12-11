import { z } from 'zod';
import { type McpScope, McpScopeSchema } from './scopes';

/** MCP-SERVER-PLAN 4.2: `GET /api/v1/oauth/consent/:requestId`, what the consent page shows. */
export interface McpConsentView {
  /** False: this account can't connect AI tools yet; the page offers Deny only. */
  available: boolean;
  nonce: string;
  client: {
    name: string;
    logoUri: string | null;
    clientUri: string | null;
    /** Where the browser goes back to (a host, or the app's own scheme). */
    redirectHost: string;
    /** A known app (Claude, ChatGPT, VS Code); others show "unverified". */
    verified: boolean;
  };
  scopes: { id: McpScope; label: string }[];
  /** `sharedBy`: the owner's name, on a project someone shared with this account (TEAMS-PLAN TM1.2). */
  projects: { id: string; name: string; status: string; sharedBy?: string }[];
  /** MCP-FIRST-PLAN MF3.4: the project the owner opened the connect card from (within 15 minutes), pre-ticked. */
  preselectedProjectIds: string[];
}

/** MF3.4: `POST /api/v1/mcp-connections/connecting`, the builder's connect card was opened in this project. */
export const McpConnectingRequestSchema = z.object({ projectId: z.uuid() }).strict();
export type McpConnectingRequest = z.infer<typeof McpConnectingRequestSchema>;

/**
 * `PUT /api/v1/mcp-connections/request`: what a new owner typed on the landing page before signing up, kept for their
 * own AI (it reads it with `read_messages`, you 2026-12-07). `null` clears it.
 */
export const McpOwnerRequestSchema = z
  .object({ text: z.string().trim().max(4_000).nullable() })
  .strict();
export type McpOwnerRequest = z.infer<typeof McpOwnerRequestSchema>;

/** `POST /api/v1/oauth/consent/:requestId`: Allow with what was picked, or Deny. */
export const McpConsentDecisionSchema = z
  .object({
    nonce: z.string().min(1).max(100),
    approve: z.boolean(),
    scopes: z.array(McpScopeSchema).max(10).optional(),
    projectIds: z.array(z.uuid()).max(200).optional(),
    allProjects: z.boolean().optional(),
  })
  .strict();
export type McpConsentDecision = z.infer<typeof McpConsentDecisionSchema>;

export interface McpConsentResult {
  /** Where to send the browser: the app's redirect URI with a code, or with `error=access_denied`. */
  redirectTo: string;
}
