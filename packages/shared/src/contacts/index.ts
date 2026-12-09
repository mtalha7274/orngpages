import { z } from 'zod';

/** Leads (the people who filled in a site's contact form), the bell's notifications, and what a contact form posts. */

const isoDateTime = z.iso.datetime({ offset: true });

export const ContactStatusSchema = z.enum(['NEW', 'CONTACTED', 'BOOKED', 'LOST']);
export type ContactStatus = z.infer<typeof ContactStatusSchema>;

/** CLONE-IMPORT-PLAN LF1.2: what one form field may hold. A list is a checkbox group's ticked options. */
export const LEAD_FIELDS_MAX = 50;
export const LEAD_FIELD_KEY_MAX = 64;
export const LEAD_FIELD_VALUE_MAX = 5000;
/** All of a submission's fields together, as JSON. */
export const LEAD_FIELDS_TOTAL_MAX = 20_000;

/** Keys a form posts that are never the visitor's answers: the form's id, the spam traps, Turnstile and an exported
 * copy's return address. The kit renames a field that would use one (`company` becomes `company_name`). */
export const LEAD_RESERVED_KEYS: readonly string[] = [
  'formKey',
  'company',
  '_t',
  '_return',
  '_base',
  'cf-turnstile-response',
  'fields',
];

/** The four fields every lead form has had, kept in their own columns (and the shorthands of `<LeadForm fields>`). */
export const LEAD_CORE_KEYS: readonly string[] = ['name', 'email', 'phone', 'message'];

/** LF2.1: the kinds of field `<LeadForm fields>` can show. */
export const LEAD_FIELD_TYPES = [
  'text',
  'email',
  'tel',
  'textarea',
  'number',
  'date',
  'time',
  'url',
  'select',
  'radio',
  'checkbox',
  'checkboxes',
] as const;
export type LeadFieldType = (typeof LEAD_FIELD_TYPES)[number];

export const LeadFieldValueSchema = z.union([
  z.string().max(LEAD_FIELD_VALUE_MAX),
  z.array(z.string().max(LEAD_FIELD_VALUE_MAX)).max(LEAD_FIELDS_MAX),
]);
export type LeadFieldValue = z.infer<typeof LeadFieldValueSchema>;

/** One answer on a lead, with the label the form showed. Kept as a list so the form's order survives jsonb. */
export const ContactFieldSchema = z.object({
  name: z.string(),
  label: z.string(),
  type: z.string().optional(),
  value: LeadFieldValueSchema,
});
export type ContactField = z.infer<typeof ContactFieldSchema>;

/** One entry in a lead's activity timeline (F10.5.2). */
export const ContactActivitySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('submission'),
    message: z.string().nullable(),
    /** CLONE-IMPORT-PLAN LF3.2: what that submission held, in the form's order. */
    fields: z.array(ContactFieldSchema).optional(),
    at: isoDateTime,
  }),
  z.object({
    type: z.literal('status-change'),
    from: ContactStatusSchema,
    to: ContactStatusSchema,
    by: z.enum(['OWNER', 'AI']),
    at: isoDateTime,
  }),
  z.object({
    type: z.literal('note'),
    text: z.string(),
    by: z.enum(['OWNER', 'AI']),
    at: isoDateTime,
  }),
]);
export type ContactActivity = z.infer<typeof ContactActivitySchema>;

/** A lead, for the Leads tab (`GET /projects/:projectId/contacts`) and its drawer (F10.4, F10.5). */
export const ContactSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  status: ContactStatusSchema,
  source: z.string(),
  /** CODE-EXPORT-PLAN CE4.5: the outside site the latest message came from (`https://www.example.com`), else null. */
  origin: z.string().nullable().optional(),
  message: z.string().nullable(),
  /** LF3.1: the latest submission's fields, in the form's order (empty for leads from before LF1). */
  fields: z.array(ContactFieldSchema).default([]),
  /** The form it came through last (`contact`, `quote`); null for leads from before LF1.1. */
  formKey: z.string().nullable().default(null),
  notes: z.string().nullable(),
  /** Submitted the contact form more than once. */
  returning: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type Contact = z.infer<typeof ContactSchema>;

export const ContactDetailSchema = ContactSchema.extend({
  activity: z.array(ContactActivitySchema),
});
export type ContactDetail = z.infer<typeof ContactDetailSchema>;

export const ContactListSchema = z.object({
  items: z.array(ContactSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
  /** Count per status among the current search filters, ignoring the status filter itself, for the "New 3" chips. */
  statusCounts: z.record(ContactStatusSchema, z.number().int().nonnegative()),
});
export type ContactList = z.infer<typeof ContactListSchema>;

/** The owner's changes to a lead: its status, a note, or marking it as spam (hidden, and later messages too). */
export const UpdateContactSchema = z
  .object({
    status: ContactStatusSchema.optional(),
    note: z.string().trim().min(1).max(2000).optional(),
    spam: z.boolean().optional(),
    /** The owner's time zone, for the note's timestamp. */
    timezone: z.string().max(64).optional(),
  })
  .refine((value) => [value.status, value.note, value.spam].some((item) => item !== undefined), {
    message: 'Nothing to change',
  });
export type UpdateContact = z.infer<typeof UpdateContactSchema>;

/** `GET /notifications` (F10.3). */
export const NotificationTypeSchema = z.enum(['lead', 'domain', 'billing', 'publish', 'order']);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const NotificationSchema = z.object({
  id: z.string().min(1),
  type: NotificationTypeSchema,
  title: z.string(),
  body: z.string(),
  /** In-app link to open when clicked. */
  link: z.string(),
  /** MULTI-PROJECT M4.3: the site it's about (null for account-wide ones like billing). */
  siteName: z.string().nullable().optional(),
  read: z.boolean(),
  createdAt: isoDateTime,
});
export type Notification = z.infer<typeof NotificationSchema>;

export const NotificationListSchema = z.object({
  items: z.array(NotificationSchema),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationList = z.infer<typeof NotificationListSchema>;

/** LF1.2: the visitor's answers, within the caps. */
export const LeadFieldsSchema = z
  .record(z.string().min(1).max(LEAD_FIELD_KEY_MAX), LeadFieldValueSchema)
  .refine((fields) => Object.keys(fields).length <= LEAD_FIELDS_MAX, {
    message: `At most ${LEAD_FIELDS_MAX} fields`,
  })
  .refine((fields) => JSON.stringify(fields).length <= LEAD_FIELDS_TOTAL_MAX, {
    message: 'The answers are too long',
  });

/** A plain form post is flat (`budget=…&services=a&services=b`): every key that isn't one of ours is an answer. A JSON
 * post may also send them as `fields`. The four core keys are answers too, so `fields` holds the whole form. */
function gatherFields(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return body;
  }
  const record = body as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  const nested = record.fields;
  if (typeof nested === 'object' && nested !== null && !Array.isArray(nested)) {
    Object.assign(fields, nested);
  }
  for (const [key, value] of Object.entries(record)) {
    if (!LEAD_RESERVED_KEYS.includes(key) && !(key in fields)) {
      fields[key] = value;
    }
  }
  return { ...record, fields };
}

/** `POST /_forms/contact` on the `sites` process (B11.1), and an exported copy's `POST /api/v1/forms/:projectId`: JSON
 * from the runtime script, or urlencoded from a plain form post. `name`, `email`, `phone` and `message` keep their
 * columns; every answer, those four included, is in `fields` (LF1.2). Which fields are required depends on the
 * published form, checked server-side rather than here. */
export const ContactSubmissionSchema = z.preprocess(
  gatherFields,
  z.object({
    formKey: z.string().trim().min(1).max(40),
    name: z.string().trim().max(100).default(''),
    email: z.string().trim().max(254).default(''),
    phone: z.string().trim().max(30).default(''),
    message: z.string().trim().max(5000).default(''),
    /** Honeypot field: real visitors never fill this in (B11.1.4). */
    company: z.string().max(500).default(''),
    /** Client-side render timestamp (ms): under the time-trap threshold means a bot (B11.1.4). */
    _t: z.string().default(''),
    fields: LeadFieldsSchema.default({}),
  }),
);
export type ContactSubmission = z.infer<typeof ContactSubmissionSchema>;

/** LF3.1: `GET /projects/:projectId/contacts/forms`, the forms leads came through, for the form filter. */
export const ContactFormsSchema = z.object({
  forms: z.array(z.object({ formKey: z.string(), count: z.number().int().nonnegative() })),
});
export type ContactForms = z.infer<typeof ContactFormsSchema>;

/** LF3.3: `GET /projects/:projectId/contacts/table?form=`, one form's leads with a column per field. */
export const ContactTableSchema = z.object({
  formKey: z.string(),
  columns: z.array(z.object({ name: z.string(), label: z.string() })),
  rows: z.array(
    z.object({
      id: z.string(),
      status: ContactStatusSchema,
      createdAt: isoDateTime,
      values: z.record(z.string(), LeadFieldValueSchema),
    }),
  ),
  /** More leads than the table holds (the newest are shown). */
  truncated: z.boolean(),
});
export type ContactTable = z.infer<typeof ContactTableSchema>;
