import { z } from 'zod';
import { HttpsUrlSchema, PhoneSchema } from '../sections/primitives';
import {
  AddressSchema,
  OpeningHoursSchema,
  SOCIAL_NETWORKS,
  type SiteSettings,
  type SocialNetwork,
} from '../site-settings';

/**
 * APP-INTENT-PLAN AD9–AD11: a form in the chat for facts only the owner knows (phone, address, hours), instead of a
 * numbered list of questions. Typed fields, prefilled from what's known, checked by type; values that are business
 * details are saved straight to the site settings, with no AI call. There's no password, key or card type, on purpose:
 * secrets are never asked for in a form or the chat.
 */

export const DETAIL_FIELD_TYPES = [
  'text',
  'phone',
  'email',
  'address',
  'hours',
  'url',
  'number',
  'choice',
] as const;
export type DetailFieldType = (typeof DETAIL_FIELD_TYPES)[number];

/** AD9: at most 8 fields; more means two forms. */
export const MAX_DETAIL_FIELDS = 8;

/** Business details a form can save directly, and the type each one must be. Socials are links. */
export const SETTING_DETAIL_TYPES = {
  phone: 'phone',
  email: 'email',
  address: 'address',
  hours: 'hours',
  serviceArea: 'text',
  tagline: 'text',
  bookingUrl: 'url',
  ...(Object.fromEntries(SOCIAL_NETWORKS.map((network) => [network, 'url'])) as Record<
    SocialNetwork,
    'url'
  >),
} as const satisfies Record<string, DetailFieldType>;
export type SettingDetailKey = keyof typeof SETTING_DETAIL_TYPES;

export const DetailFieldSchema = z
  .object({
    /** A business detail's name (`phone`, `hours`, `instagram`…) saves to the site settings; any other key is
     * passed to the AI as data. */
    key: z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, 'Use letters, digits and _ (start with a letter)'),
    label: z.string().trim().min(1).max(80),
    type: z.enum(DETAIL_FIELD_TYPES),
    required: z.boolean().default(false),
    /** `choice` only: the answers to pick from. */
    options: z.array(z.string().trim().min(1).max(60)).min(2).max(8).optional(),
    /** What's already known, shown filled in. Business details are prefilled from the settings by the server. */
    prefill: z.unknown().optional(),
    /** A short example or hint under the field. */
    hint: z.string().trim().max(120).optional(),
  })
  .refine((field) => field.type !== 'choice' || (field.options?.length ?? 0) >= 2, {
    message: 'A choice field needs at least 2 options.',
    path: ['options'],
  });
export type DetailField = z.infer<typeof DetailFieldSchema>;

export const DetailsRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    /** One line on why these are asked. */
    intro: z.string().trim().max(200).optional(),
    fields: z.array(DetailFieldSchema).min(1).max(MAX_DETAIL_FIELDS),
  })
  .refine((form) => new Set(form.fields.map((field) => field.key)).size === form.fields.length, {
    message: 'Each field needs its own key.',
    path: ['fields'],
  });
export type DetailsRequest = z.infer<typeof DetailsRequestSchema>;

/** The chat's form card (`data-details`). `answer` is set once the owner saves or skips it; older forms are read-only. */
export const DetailsFormDataSchema = z.object({
  formId: z.string().min(1),
  title: z.string(),
  intro: z.string().nullable().default(null),
  fields: z.array(DetailFieldSchema),
  answer: z.enum(['saved', 'skipped']).nullable().default(null),
});
export type DetailsFormData = z.infer<typeof DetailsFormDataSchema>;

/** `POST /projects/:projectId/details`: the owner's answers (AD10). Saved without an AI call; the answer that comes
 * back is then sent with a chat message, so the AI puts the values on the page. */
export const DetailsSubmissionSchema = z.object({
  /** The chat the form is in (to mark the card answered). */
  sessionId: z.string().min(1).max(64).nullable().default(null),
  /** The form card it answers, or null for a form opened from a chip or Home's next steps (AD11). */
  formId: z.string().min(1).max(100).nullable().default(null),
  title: z.string().trim().min(1).max(80),
  fields: z.array(DetailFieldSchema).min(1).max(MAX_DETAIL_FIELDS),
  /** By field key; a field left empty is missing here. */
  values: z.record(z.string(), z.unknown()),
});
export type DetailsSubmission = z.input<typeof DetailsSubmissionSchema>;

export type SaveDetailsResponse = { answer: DetailsAnswer };

/** What a user message that saved a form carries (metadata), for the AI as data, never re-read from prose. */
export const DetailsAnswerSchema = z.object({
  title: z.string(),
  values: z
    .array(
      z.object({
        key: z.string().max(40),
        label: z.string().max(80),
        type: z.enum(DETAIL_FIELD_TYPES),
        value: z.unknown(),
      }),
    )
    .max(MAX_DETAIL_FIELDS),
  /** The business details already saved to the settings. */
  saved: z.array(z.string().max(40)).max(MAX_DETAIL_FIELDS).default([]),
});
export type DetailsAnswer = z.infer<typeof DetailsAnswerSchema>;

const HoursValueSchema = z.array(OpeningHoursSchema).min(1).max(7);

const VALUE_SCHEMAS: Record<DetailFieldType, z.ZodType> = {
  text: z.string().trim().min(1).max(500),
  phone: PhoneSchema,
  email: z.email('Enter a valid email address'),
  address: AddressSchema,
  hours: HoursValueSchema,
  url: z
    .string()
    .trim()
    .transform((value) =>
      /^https?:\/\//i.test(value) ? value.replace(/^http:/i, 'https:') : `https://${value}`,
    )
    .pipe(HttpsUrlSchema),
  number: z.coerce.number().finite(),
  choice: z.string().trim().min(1),
};

/** True for a value the owner left empty (an empty string, an address with no first line, no hours). */
export function isEmptyDetail(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  if (typeof value === 'string') {
    return value.trim() === '';
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).every(
      (part) => typeof part !== 'string' || part.trim() === '',
    );
  }
  return false;
}

export type DetailCheck = { ok: true; value: unknown } | { ok: false; message: string };

/** AD10: one field's value, checked by its type (the same check in the form and on the server). */
export function checkDetailValue(field: DetailField, value: unknown): DetailCheck {
  const parsed = VALUE_SCHEMAS[field.type].safeParse(value);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Check this field' };
  }
  if (field.type === 'choice' && !field.options?.includes(parsed.data as string)) {
    return { ok: false, message: 'Pick one of the options' };
  }
  return { ok: true, value: parsed.data };
}

/** Every field's value checked: the clean values and the problems by key. Empty optional fields are left out. */
export function checkDetails(
  fields: readonly DetailField[],
  values: Readonly<Record<string, unknown>>,
): { values: Record<string, unknown>; problems: Record<string, string> } {
  const clean: Record<string, unknown> = {};
  const problems: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (isEmptyDetail(value)) {
      if (field.required) {
        problems[field.key] = 'Fill this in, or skip the form';
      }
      continue;
    }
    const checked = checkDetailValue(field, value);
    if (checked.ok) {
      clean[field.key] = checked.value;
    } else {
      problems[field.key] = checked.message;
    }
  }
  return { values: clean, problems };
}

/**
 * PROTOTYPE-QUALITY-PLAN PQ1.9: a details form answered in the question dock (one free-text answer per field) as a
 * submission the server saves. An answer that passes its field's check keeps the type (so a phone saves as the phone);
 * anything else, and every address or opening hours (the dock can't give their parts), goes as text, still recorded
 * and still given to the AI. Unanswered fields are left out.
 */
export function dockedDetails(
  fields: readonly DetailField[],
  answers: readonly (string | null)[],
): { fields: DetailField[]; values: Record<string, string> } {
  const out: DetailField[] = [];
  const values: Record<string, string> = {};
  fields.forEach((field, index) => {
    const text = answers[index]?.trim() ?? '';
    if (!text) {
      out.push(field);
      return;
    }
    const keepsType =
      field.type !== 'address' && field.type !== 'hours' && checkDetailValue(field, text).ok;
    out.push(keepsType ? field : { ...field, type: 'text', options: undefined, required: false });
    values[field.key] = text;
  });
  return { fields: out, values };
}

/** A field that is a business detail of the right type. */
export function settingKeyOf(field: Pick<DetailField, 'key' | 'type'>): SettingDetailKey | null {
  const key = field.key as SettingDetailKey;
  return Object.hasOwn(SETTING_DETAIL_TYPES, key) && SETTING_DETAIL_TYPES[key] === field.type
    ? key
    : null;
}

/** AD10: the clean values that are business details, as a settings patch (socials nested). */
export function settingsPatchFromDetails(
  fields: readonly DetailField[],
  values: Readonly<Record<string, unknown>>,
): Partial<SiteSettings> {
  const patch: Record<string, unknown> = {};
  const socials: Record<string, unknown> = {};
  for (const field of fields) {
    const key = settingKeyOf(field);
    if (!key || !(field.key in values)) {
      continue;
    }
    if ((SOCIAL_NETWORKS as readonly string[]).includes(key)) {
      socials[key] = values[field.key];
    } else {
      patch[key] = values[field.key];
    }
  }
  if (Object.keys(socials).length > 0) {
    patch.socials = socials;
  }
  return patch;
}

/** What's known already, for `prefill` (AD9: "re-check prefill on open"). */
export function settingPrefill(field: DetailField, settings: SiteSettings): unknown {
  const key = settingKeyOf(field);
  if (!key) {
    return undefined;
  }
  if ((SOCIAL_NETWORKS as readonly string[]).includes(key)) {
    return settings.socials[key as SocialNetwork];
  }
  return (settings as Record<string, unknown>)[key];
}

/** The fields with what the settings already say filled in. */
export function withSettingPrefill(
  fields: readonly DetailField[],
  settings: SiteSettings,
): DetailField[] {
  return fields.map((field) => {
    const known = settingPrefill(field, settings);
    return known === undefined || isEmptyDetail(known) ? field : { ...field, prefill: known };
  });
}

/** Legacy next-step chips: text for the chat, or a form opened in place (AD11). Nothing writes them any more; old
 * chats still carry them. */
export const SuggestionItemSchema = z.union([
  z.string(),
  z.object({ label: z.string(), details: DetailsRequestSchema }),
]);

/** One line per answer, for the owner's chat bubble (the AI reads the values as data, not this). */
export function detailsSummaryText(answer: DetailsAnswer): string {
  const lines = answer.values.map(
    ({ label, type, value }) => `${label}: ${formatDetail(type, value)}`,
  );
  return [`My details (${answer.title}):`, ...lines].join('\n').slice(0, 4000);
}

const DAY_NAMES: Record<string, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

export function formatDetail(type: DetailFieldType, value: unknown): string {
  if (type === 'address' && value && typeof value === 'object') {
    const address = value as Record<string, string | undefined>;
    return [
      address.line1,
      address.line2,
      address.city,
      address.region,
      address.postalCode,
      address.country,
    ]
      .filter(Boolean)
      .join(', ');
  }
  if (type === 'hours' && Array.isArray(value)) {
    return (value as { day: string; open?: string; close?: string; closed: boolean }[])
      .map(
        (day) =>
          `${DAY_NAMES[day.day] ?? day.day} ${day.closed ? 'closed' : `${day.open ?? ''}–${day.close ?? ''}`}`,
      )
      .join(', ');
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}
