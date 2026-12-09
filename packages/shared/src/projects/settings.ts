import { z } from 'zod';

const date = z.iso.datetime({ offset: true });
export const RenameProjectRequestSchema = z.object({
  name: z.string().trim().min(1, 'Enter a project name').max(80, 'Use at most 80 characters'),
});
export const CreateProjectTransferSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});
export const ProjectTransferSchema = z.object({
  id: z.string(),
  recipientEmail: z.string(),
  expiresAt: date,
  sentAt: date.nullable(),
  lastAttemptAt: date,
  delivery: z.enum(['sent', 'failed']),
});
export type ProjectTransfer = z.infer<typeof ProjectTransferSchema>;
export const ProjectSettingsSchema = z.object({
  owner: z.object({ name: z.string().nullable(), email: z.string() }),
  transfer: ProjectTransferSchema.nullable(),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;
export const TransferInvitationSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  senderName: z.string().nullable(),
  senderEmail: z.string(),
  recipientEmail: z.string(),
  expiresAt: date,
  published: z.boolean(),
});
export type TransferInvitation = z.infer<typeof TransferInvitationSchema>;
export const TransferAcceptedSchema = z.object({ projectId: z.string() });

/** `GET /projects/:id/site-icon`: the browser tab icon the owner picked, if any, and what shows without one. */
export const SiteIconSchema = z.object({
  icon: z.object({ assetId: z.string(), url: z.url() }).nullable(),
  /** Without an icon of its own, the live site's tab shows the logo (true) or the site's initials. */
  usesLogo: z.boolean(),
});
export type SiteIcon = z.infer<typeof SiteIconSchema>;

/** `PUT /projects/:id/site-icon`: an uploaded image of the project, or null to go back to the logo or initials. */
export const SetSiteIconSchema = z.object({ assetId: z.string().min(1).nullable() });
export type SetSiteIcon = z.infer<typeof SetSiteIconSchema>;
