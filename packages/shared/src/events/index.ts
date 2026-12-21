import { z } from 'zod';

/**
 * MCP-FIRST-PLAN MF5: what of a project changed, so every open screen refreshes only what it shows. `meta`: name,
 * tagline and other project fields; `code`: files and history; `publish`: deployments and the live state;
 * `builder`: the builder's chats and runs; `domain`: the custom domain; `log`: the shared log with the owner's AI
 * (MF4). MF6: `records`: the site's data (products, a menu); `capabilities`: what the project has on; `store`: the
 * store's settings and orders; `settings`: the business's details (phone, hours, address).
 * `backend`: the owner's own Supabase (its state, changes, checklist).
 */
export const PROJECT_PARTS = [
  'meta',
  'code',
  'publish',
  'builder',
  'domain',
  'log',
  'records',
  'capabilities',
  'store',
  'settings',
  'backend',
] as const;
export type ProjectPart = (typeof PROJECT_PARTS)[number];

/** `GET /api/v1/events` (F10.1): kept intentionally tiny since `EventsProvider` mounts for every authenticated
 * page load — the richer notification shapes it triggers a refetch of live in `@repo/shared/contacts`. */
export const ServerEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('domain.updated'), projectId: z.string().min(1) }),
  /** A deployment's status changed (B10.2.2/2.4) — the dashboard actually polls `GET /deployments/:id`
   * rather than relying on this, but `publish_site` (B9's the AI tool) waits on it to avoid polling itself. */
  z.object({
    type: z.literal('deployment.updated'),
    projectId: z.string().min(1),
    deploymentId: z.string().min(1),
    status: z.enum(['QUEUED', 'BUILDING', 'LIVE', 'FAILED']),
    url: z.url().optional(),
  }),
  z.object({ type: z.literal('subscription.updated') }),
  /** A page mutation landed from *some* source (B5.4.6) — cross-tab sync for a tab that isn't the one
   * actively chatting. The richer per-edit payload (affected sections, theme/settings flags) only needs to
   * reach the tab running the chat turn that caused it, so it travels on that turn's own SSE stream
   * instead (B9's chat event union) — this one just tells idle tabs "refetch the page". */
  z.object({
    type: z.literal('page.updated'),
    projectId: z.string().min(1),
    contentVersion: z.number().int().nonnegative(),
    /** Set for edits the AI made (AGENT-PLAN A9.1), so every window's preview can highlight the change, not
     * just the one whose chat made it. */
    changeSetId: z.string().optional(),
    affectedSectionIds: z.array(z.string()).optional(),
  }),
  /** An async-processed upload (B6.1.3) finished — tells a tab polling `GET .../assets` to stop and refetch. */
  z.object({
    type: z.literal('asset.updated'),
    projectId: z.string().min(1),
    assetId: z.string().min(1),
    status: z.enum(['READY', 'FAILED']),
  }),
  /** A `Notification` row was created (B11.5.1) — deliberately thin like `domain.updated`/`subscription.updated`:
   * the client refetches `GET /notifications` rather than receiving the full row inline. */
  z.object({ type: z.literal('notification.created'), notificationId: z.string().min(1) }),
  /** An agent run changed state (AGENT-PLAN A1.6): drives the working/queued dots in the chat list and lets
   * a tab showing that chat reconnect to its stream when a queued run starts. */
  z.object({
    type: z.literal('agent.run.updated'),
    projectId: z.string().min(1),
    sessionId: z.string().min(1),
    runId: z.string().min(1),
    status: z.enum([
      'QUEUED',
      'RUNNING',
      'AWAITING_APPROVAL',
      'COMPLETED',
      'FAILED',
      'ABORTED',
      'INTERRUPTED',
      'CANCELLED',
    ]),
  }),
  /** A chat was created, renamed, archived or auto-titled. */
  z.object({
    type: z.literal('agent.session.updated'),
    projectId: z.string().min(1),
    sessionId: z.string().min(1),
  }),
  z.object({
    type: z.literal('project.ownership.changed'),
    projectId: z.string(),
    previousOwnerId: z.string(),
    ownerId: z.string(),
  }),
  /** MF5: the account's project list changed (a project was created, renamed or deleted somewhere else). */
  z.object({ type: z.literal('projects.changed') }),
  /** MF5: parts of one project changed (by a connected AI, or another tab). */
  z.object({
    type: z.literal('project.changed'),
    projectId: z.string().min(1),
    parts: z.array(z.enum(PROJECT_PARTS)).min(1),
  }),
  /** MF5: a connected app started or stopped holding the project (MCP-SERVER-PLAN 6.3), or the owner took over. */
  z.object({ type: z.literal('mcp.lease.updated'), projectId: z.string().min(1) }),
  /** MF5: a connection was approved, first used, or revoked. */
  z.object({ type: z.literal('mcp.connection.updated'), grantId: z.string().min(1) }),
  /** MF3.8: a connected AI made a project (`create_project`): an open builder or project list opens it. */
  z.object({
    type: z.literal('mcp.project.created'),
    projectId: z.string().min(1),
    name: z.string(),
    clientName: z.string(),
  }),
  /**
   * TEAMS-PLAN TM1.4: the owner changed this person's access to a project they share: `removed` (or paused) closes
   * it on their screens; `rights` reloads it with what they may do now.
   */
  z.object({
    type: z.literal('project.access'),
    projectId: z.string().min(1),
    change: z.enum(['removed', 'rights']),
  }),
  z.object({ type: z.literal('ping') }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;
