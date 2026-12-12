import { z } from 'zod';
import type { CapabilityId } from '../app/capabilities';

/**
 * TEAMS-PLAN TM1: what a person may do in a project. The owner holds every right. An install that lets other people
 * into a project (the hosted product's teams) gives them some; a self-hosted install has only the owner.
 *
 * - `view`: the project, its preview on preview data, the changes timeline, analytics.
 * - `chat`: our agent (spending the owner's credits), plan mode, the agent's questions.
 * - `edit`: on-page edits, images and photos, SEO.
 * - `code`: the Code view, file tools, Undo, the app's setup (schema, rules, visitor sign-in, form addresses),
 *   free capabilities, the code download.
 * - `publish`: publish and unpublish.
 * - `customers`: live records, leads and contacts, visitor accounts, visitor files, orders, the project's data export.
 * - `domains`: connect, check and remove the custom domain.
 * - `secrets`: add, replace and delete secret values (never read back by anyone).
 * - `owner`: everything else: billing, members, deleting, transfers, the address, paid and keyed capabilities.
 */
export const PROJECT_RIGHTS = [
  'view',
  'chat',
  'edit',
  'code',
  'publish',
  'customers',
  'domains',
  'secrets',
  'owner',
] as const;
export const ProjectRightSchema = z.enum(PROJECT_RIGHTS);
export type ProjectRight = z.infer<typeof ProjectRightSchema>;

/** What the signed-in person may do in a project they don't own (missing on a project they own: every right). */
export const SharedAccessSchema = z.object({
  rights: z.array(ProjectRightSchema),
  /** The owner's name, for "Shared by …" and "Ask … to turn this on". */
  ownerName: z.string().nullable(),
});
export type SharedAccess = z.infer<typeof SharedAccessSchema>;

/** The 403 a project route answers when the person can see the project but lacks the right. */
export const PROJECT_RIGHT_ERROR = 'PROJECT_RIGHT';

/** TEAMS-PLAN TM8.4: the 403 for someone on the project's team while it's paused (the owner's plan has no team now);
 * `details.ownerName` says whom to ask. */
export const TEAM_PAUSED_ERROR = 'TEAM_PAUSED';

/** Capabilities that take money or keys stay the owner's to turn on (TEAMS-PLAN §3). */
export const OWNER_ONLY_CAPABILITIES: readonly CapabilityId[] = ['chatbot', 'ai', 'store'];

/** Whether a person with these rights (missing: the owner) holds `right`. */
export function hasProjectRight(
  access: SharedAccess | undefined | null,
  right: ProjectRight,
): boolean {
  return !access || access.rights.includes(right);
}
