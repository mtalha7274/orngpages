import { z } from 'zod';
import type { ProjectRight } from './access';

/**
 * TEAMS-PLAN TM2: the hosted product's teams, the API's shapes only (the core has no team screens or logic, TM0.1).
 * An owner shares a project with Developers and Editors (TM0.2); switches add rights to the role (§3).
 */
export const TEAM_ROLES = ['DEVELOPER', 'EDITOR'] as const;
export const TeamRoleSchema = z.enum(TEAM_ROLES);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

export const TeamSwitchesSchema = z.object({
  /** Publish and take offline. On by default for a Developer (OS6.12), off for an Editor. */
  canPublish: z.boolean(),
  /** Customers' data: live records, leads, visitor accounts, orders. Off by default. */
  canSeeCustomers: z.boolean(),
  /** Connect, change and remove the domain. Developers only; off by default. */
  canDomains: z.boolean(),
});
export type TeamSwitches = z.infer<typeof TeamSwitchesSchema>;

export const DEFAULT_SWITCHES: Record<TeamRole, TeamSwitches> = {
  DEVELOPER: { canPublish: true, canSeeCustomers: false, canDomains: false },
  EDITOR: { canPublish: false, canSeeCustomers: false, canDomains: false },
};

/** What a member may do: the role's rights plus its switches (§3). */
export function memberRights(role: TeamRole, switches: TeamSwitches): ProjectRight[] {
  const rights: ProjectRight[] = ['view', 'chat', 'edit'];
  if (role === 'DEVELOPER') rights.push('code', 'secrets');
  if (switches.canPublish) rights.push('publish');
  if (switches.canSeeCustomers) rights.push('customers');
  if (role === 'DEVELOPER' && switches.canDomains) rights.push('domains');
  return rights;
}

const Email = z.string().trim().toLowerCase().email().max(254);

export const InviteMemberRequestSchema = z.object({
  email: Email,
  role: TeamRoleSchema,
  canPublish: z.boolean().optional(),
  canSeeCustomers: z.boolean().optional(),
  canDomains: z.boolean().optional(),
});
export type InviteMemberRequest = z.infer<typeof InviteMemberRequestSchema>;

export const UpdateMemberRequestSchema = z.object({
  role: TeamRoleSchema.optional(),
  canPublish: z.boolean().optional(),
  canSeeCustomers: z.boolean().optional(),
  canDomains: z.boolean().optional(),
  /** Whole credits a calendar month; null, no limit (TM4). */
  monthlyCreditLimit: z.number().int().min(0).max(1_000_000).nullable().optional(),
});
export type UpdateMemberRequest = z.infer<typeof UpdateMemberRequestSchema>;

export const TeamMemberSchema = TeamSwitchesSchema.extend({
  userId: z.string(),
  name: z.string().nullable(),
  /** Shown to the owner only; members see names (§3). */
  email: z.string().nullable(),
  role: TeamRoleSchema,
  monthlyCreditLimit: z.number().nullable(),
  joinedAt: z.string(),
  you: z.boolean(),
  /** TEAMS-PLAN TM6 (§7): our team suspended this account, so their membership doesn't work for now. */
  suspended: z.boolean().optional(),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

export const TeamInviteSchema = TeamSwitchesSchema.extend({
  id: z.string(),
  email: z.string(),
  role: TeamRoleSchema,
  expiresAt: z.string(),
  /** Null when the email didn't go out; Resend sends it again. */
  sentAt: z.string().nullable(),
});
export type TeamInvite = z.infer<typeof TeamInviteSchema>;

export const TeamSchema = z.object({
  /** The person asking is the owner (they see emails, invites and the controls). */
  owner: z.boolean(),
  ownerName: z.string().nullable(),
  members: z.array(TeamMemberSchema),
  invites: z.array(TeamInviteSchema),
  /** The account's member cap on its plan (0 on Free), and the people it counts now (members and pending invites,
   * each person once across the account's projects). */
  cap: z.number().int(),
  used: z.number().int(),
  /** Members can't open the project now: the owner's plan doesn't include a team (Free, or a lapsed payment). */
  paused: z.boolean(),
});
export type Team = z.infer<typeof TeamSchema>;

/** The invite page (`/team-invites/<token>`), before Accept or Decline. */
export const TeamInvitationSchema = TeamSwitchesSchema.extend({
  inviteId: z.string(),
  projectName: z.string(),
  ownerName: z.string(),
  role: TeamRoleSchema,
  /** The invited address, partly hidden ("s***@example.com"). */
  email: z.string(),
  expiresAt: z.string(),
  /** Signed in with the invited address. */
  matches: z.boolean(),
});
export type TeamInvitation = z.infer<typeof TeamInvitationSchema>;

export const TeamInviteAcceptedSchema = z.object({ projectId: z.string() });
