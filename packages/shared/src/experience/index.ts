import { z } from 'zod';

/**
 * docs/EXPERIENCE-PLAN.md: the owner's phone alerts and the closed-today banner. Defined once for the backend and the
 * dashboard.
 */

const isoDateTime = z.iso.datetime({ offset: true });

/** U8.2: "Closed today" / holiday hours: a banner on the live site that removes itself after `until`. */
export const ClosedNoticeSchema = z.object({
  message: z.string().trim().min(1).max(160),
  /** The banner hides itself from this moment on. */
  until: isoDateTime,
});
export type ClosedNotice = z.infer<typeof ClosedNoticeSchema>;

/** U8.4: where alerts for new orders and form messages go besides email and push. SMS/WhatsApp cost per message,
 * so off by default. */
export const LeadAlertsSchema = z.object({
  sms: z.boolean(),
  whatsapp: z.boolean(),
  /** International format, e.g. +14155550123. */
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, 'Use the international format, like +14155550123')
    .nullable(),
});
export type LeadAlerts = z.infer<typeof LeadAlertsSchema>;

/** U5.3: a browser's push subscription (what `PushManager.subscribe()` returns, as JSON). */
export const PushSubscriptionRequestSchema = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(300), auth: z.string().min(1).max(100) }),
});
export type PushSubscriptionRequest = z.infer<typeof PushSubscriptionRequestSchema>;

/** The account's alert settings (`GET/PUT /me/alerts`). */
export const AlertSettingsSchema = z.object({
  leadAlerts: LeadAlertsSchema,
  /** RE-ENGAGEMENT-PLAN RE0: reminders and the monthly report by email (left out: unchanged). */
  reminders: z.boolean().optional(),
});
export type AlertSettings = z.infer<typeof AlertSettingsSchema>;

export const AlertSettingsResponseSchema = AlertSettingsSchema.extend({
  reminders: z.boolean(),
  /** Push is configured on the server (VAPID keys). */
  pushAvailable: z.boolean(),
  pushPublicKey: z.string().nullable(),
  /** SMS / WhatsApp are configured on the server. */
  smsAvailable: z.boolean(),
  whatsappAvailable: z.boolean(),
});
export type AlertSettingsResponse = z.infer<typeof AlertSettingsResponseSchema>;

/** RE-ENGAGEMENT-PLAN RE7: the one line the projects page shows an owner who comes back to an unfinished site. */
export const EngagementNudgeSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  /** What's waiting: publishing a site that's built. */
  action: z.literal('publish'),
});
export type EngagementNudge = z.infer<typeof EngagementNudgeSchema>;

export const EngagementNudgeResponseSchema = z.object({ nudge: EngagementNudgeSchema.nullable() });
export type EngagementNudgeResponse = z.infer<typeof EngagementNudgeResponseSchema>;
