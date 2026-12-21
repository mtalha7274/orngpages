import { z } from 'zod';
import { TableAccessSchema } from '../backend';

const isoDateTime = z.iso.datetime({ offset: true });

/** `POST /projects/:projectId/deployments` and its progress, polled via `GET /deployments/:id` (F9.3.1). */
export const DeploymentStatusSchema = z.enum(['PREPARING', 'BUILDING', 'LIVE', 'FAILED']);
export type DeploymentStatus = z.infer<typeof DeploymentStatusSchema>;

export const DeploymentSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  status: DeploymentStatusSchema,
  url: z.url().nullable(),
  createdAt: isoDateTime,
  publishedBy: z.enum(['OWNER', 'AI']),
  /** Change set summaries this deployment included, shown in "Publish 3 changes?" and the versions list. */
  changeSummaries: z.array(z.string()),
  isRollback: z.boolean(),
  /** False once the nightly retention sweep has deleted this version's files: it can no longer be restored. */
  restorable: z.boolean(),
  error: z.string().nullable(),
});
export type Deployment = z.infer<typeof DeploymentSchema>;

/** `GET /projects/:projectId/publish-readiness` (F9.2.2). */
export const PublishWarningSchema = z.object({ code: z.string(), message: z.string() });
export type PublishWarning = z.infer<typeof PublishWarningSchema>;

export const PublishReadinessSchema = z.object({
  blocking: z.array(z.string()),
  warnings: z.array(PublishWarningSchema),
  /** BUILDER-ENHANCEMENTS K4: an app still on sample data. Publish offers to set up accounts and saved data first;
   * published as it is, it's a demo (visitors see the samples, their changes stay in their own browser). */
  sampleData: z.boolean().optional(),
  /** EXTERNAL-BACKEND-PLAN EB4.7: who can see what in the owner's Supabase, said before it goes live. */
  whoCanSeeWhat: z.array(TableAccessSchema).optional(),
});
export type PublishReadiness = z.infer<typeof PublishReadinessSchema>;

/** The first thing that stops a publish: the site itself doesn't load. Anything else gives its own reason. */
export const SITE_BROKEN_MESSAGE =
  'Your project has a problem that stops it from loading. Ask the AI to fix it before publishing.';

/** K4: "Set up and publish" sends this option with its chat message: the agent makes the app real, then publishes. */
export const MAKE_REAL_PUBLISH_OPTION = 'make-real-publish';

/** `GET /projects/:projectId/slug-availability` for the first-publish address step (F9.2.1). */
export const SlugAvailabilitySchema = z.object({
  available: z.boolean(),
  suggestions: z.array(z.string()),
});
export type SlugAvailability = z.infer<typeof SlugAvailabilitySchema>;

/**
 * SECURITY-FIXES-PLAN SF1.4: the codes a publish answers with when the scam check stops it. The live version stays as
 * it was. The owner never learns which rule held a site, only these messages.
 */
export const PUBLISH_SAFETY_CODES = {
  held: 'HELD_FOR_REVIEW',
  blocked: 'BLOCKED_FOR_SAFETY',
} as const;

export const PUBLISH_SAFETY_MESSAGES = {
  held: "We're reviewing your site before it goes live. This usually takes less than a day.",
  blocked:
    "This site can't be published because it asks for sign-in or payment details for another company. If that's a mistake, contact us.",
} as const;

/** SF2.2: why a visitor reports a site. */
export const ABUSE_REPORT_REASONS = ['scam', 'illegal_goods', 'stolen_content', 'other'] as const;
export type AbuseReportReason = (typeof ABUSE_REPORT_REASONS)[number];

export const ABUSE_REPORT_REASON_LABELS: Record<AbuseReportReason, string> = {
  scam: 'Scam or phishing',
  illegal_goods: 'Illegal goods',
  stolen_content: "Someone else's content",
  other: 'Something else',
};

/** The report page's Turnstile action; a token made for another form doesn't count. */
export const ABUSE_REPORT_TURNSTILE_ACTION = 'abuse-report';

/** `POST /abuse-reports` (SF2.2): public, no account. `site` is the reported site's host. */
export const AbuseReportRequestSchema = z.object({
  site: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9.-]+(:\d{1,5})?$/, 'Enter the site address, like example.com'),
  reason: z.enum(ABUSE_REPORT_REASONS),
  details: z.string().trim().max(2000).default(''),
  email: z.union([z.literal(''), z.email()]).optional(),
  turnstileToken: z.string().max(4096).optional(),
});
export type AbuseReportRequest = z.infer<typeof AbuseReportRequestSchema>;
