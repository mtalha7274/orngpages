import { scrubSecrets } from '@repo/shared/app';
import {
  type ContactField,
  ContactSubmissionSchema,
  LEAD_CORE_KEYS,
  type LeadFieldValue,
} from '@repo/shared/contacts';
import { Injectable, Logger } from '@nestjs/common';
import type { PublishedFormField } from '../code/publish/render-code-site';
import type { DeploymentEntity, ProjectEntity } from '../database/entities';
import { ContactsService } from '../contacts/contacts.service';
import { AnalyticsCollectorService } from '../analytics/collector.service';
import { isCountedAgent } from '../analytics/user-agent';
import { FormMessagesService } from './form-messages.service';
import { FormRateLimiter } from './form-rate-limiter';

const TIME_TRAP_MS = 3_000;
const MAX_MESSAGE_URLS = 3;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface FormFailure {
  code: string;
  message: string;
  details?: { fieldErrors: Record<string, string[]> };
}

/** `ok` also covers posts dropped quietly as spam: a bot told why it was refused just adapts (B11.1.4). */
export type FormSubmitResult = { ok: true } | { ok: false; status: number; error: FormFailure };

/** What a form asks for, from the published page or the current code (CE4.2). */
export interface FormFieldRules {
  phone: 'required' | 'optional' | 'hidden';
  message: 'required' | 'optional';
  /** CLONE-IMPORT-PLAN LF2.3: every field the form declares; absent on forms published before LF2. */
  fields?: PublishedFormField[];
}

export interface FormSubmitInput {
  project: ProjectEntity;
  ip: string;
  userAgent?: string;
  body: unknown;
  /** The form's rules, or null when no form has this key. */
  findForm(formKey: string): Promise<FormFieldRules | null>;
  /** The last check before the lead is saved: Turnstile on our hosts, the daily cap for outside posts. */
  beforeSave?(): Promise<FormFailure | null>;
  /** CODE-EXPORT-PLAN CE4.4: an exported page has no script to stamp `_t`, so outside posts are checked only when
   * it's there. */
  timeTrap: 'required' | 'when-present';
  /** CE4.5: the outside site the post came from. */
  origin?: string;
  /** LF1.3: `declared` (our hosts) keeps only the fields the published form has and checks the required ones; `any`
   * (an exported copy, which may have changed its form) keeps every field within the caps. */
  fields: 'declared' | 'any';
}

/** A form's rules in a live deployment: code sites publish them, section-era deployments keep them in sections. */
export function liveFormRules(
  deployment: Pick<DeploymentEntity, 'snapshot'>,
  formKey: string,
): FormFieldRules | null {
  const formSection = deployment.snapshot.sections.find(
    (section) => section.type === 'contact-form' && section.content.formKey === formKey,
  );
  if (formSection?.type === 'contact-form') {
    return formSection.content.fields;
  }
  const codeForm = deployment.snapshot.forms?.find((form) => form.formKey === formKey);
  return codeForm
    ? { phone: codeForm.phone, message: codeForm.message, fields: codeForm.fields }
    : null;
}

/** The fields of a form published before LF2, which declares none. */
const CORE_FIELDS: PublishedFormField[] = [
  { name: 'name', label: 'Name', type: 'text', required: false },
  { name: 'email', label: 'Email', type: 'email', required: false },
  { name: 'phone', label: 'Phone', type: 'tel', required: false },
  { name: 'message', label: 'Message', type: 'textarea', required: false },
];

/** "preferred_date" → "Preferred date", for a field no published form names. */
function labelOf(name: string): string {
  const words = name.replaceAll(/[_-]+/g, ' ').trim();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : name;
}

const scrub = (value: LeadFieldValue): LeadFieldValue =>
  Array.isArray(value)
    ? value.map((item) => scrubSecrets(item.trim()).text).filter(Boolean)
    : scrubSecrets(value.trim()).text;

const isFilled = (value: LeadFieldValue) =>
  Array.isArray(value) ? value.some((item) => item.trim()) : value.trim().length > 0;

/**
 * LF1.3: the answers to keep, in the form's order with its labels: the declared fields only (`declared`), or the
 * declared ones then any others (`any`). Empty answers are left out; secrets pasted into any answer are cut (DY4.2).
 */
export function keptFields(
  posted: Record<string, LeadFieldValue>,
  declared: PublishedFormField[] | undefined,
  mode: 'declared' | 'any',
): ContactField[] {
  const kept: ContactField[] = [];
  const seen = new Set<string>();
  for (const field of declared ?? []) {
    seen.add(field.name);
    const value = posted[field.name];
    if (value !== undefined && isFilled(value)) {
      kept.push({ name: field.name, label: field.label, type: field.type, value: scrub(value) });
    }
  }
  if (mode === 'any') {
    for (const [name, value] of Object.entries(posted)) {
      if (!seen.has(name) && isFilled(value)) {
        kept.push({ name, label: labelOf(name), value: scrub(value) });
      }
    }
  }
  return kept;
}

const textOf = (value: LeadFieldValue | undefined) =>
  Array.isArray(value) ? value.join(', ') : (value ?? '');

/**
 * One site form post, from our own hosts (`POST /_forms/contact`, B11.1) or an exported copy
 * (`POST /api/v1/forms/:projectId`, CE4): the per-visitor limit, the spam traps, the field rules, then the lead and
 * the owner's alerts. Who may post, and where the visitor goes next, stay with each endpoint.
 */
@Injectable()
export class FormSubmissionService {
  private readonly logger = new Logger('forms');

  constructor(
    private readonly messages: FormMessagesService,
    private readonly contacts: ContactsService,
    private readonly rateLimiter: FormRateLimiter,
    private readonly analytics: AnalyticsCollectorService,
  ) {}

  async submit(input: FormSubmitInput): Promise<FormSubmitResult> {
    const { project, ip } = input;
    if (!(await this.rateLimiter.isAllowed(project.id, ip))) {
      return fail(429, 'RATE_LIMITED', 'Too many submissions. Please try again later.');
    }

    const parsed = ContactSubmissionSchema.safeParse(input.body);
    if (!parsed.success) {
      return fail(422, 'VALIDATION_FAILED', 'That submission looks malformed.');
    }
    const form = parsed.data;

    // Honeypot (B11.1.4): a bot fills every field, including this hidden one. Pretend success.
    if (form.company.trim().length > 0) {
      return { ok: true };
    }
    // Time trap: `_t` is the client's render timestamp (ms); faster than a person can fill the form in is a script.
    const stamp = form['_t'];
    if (stamp || input.timeTrap === 'required') {
      const renderedAt = Number(stamp);
      if (!Number.isFinite(renderedAt) || Date.now() - renderedAt < TIME_TRAP_MS) {
        return { ok: true };
      }
    }

    const rules = await input.findForm(form.formKey);
    if (!rules) {
      return fail(422, 'UNKNOWN_FORM', 'This form is no longer available.');
    }

    // LF1.3: the answers this form may carry, with its labels. A form published before LF2 declares none, so only
    // the four core fields count there.
    const fields = keptFields(
      form.fields,
      rules.fields ?? (input.fields === 'declared' ? CORE_FIELDS : undefined),
      input.fields,
    );
    const typed = (type: string) =>
      textOf(
        fields.find((field) => field.type === type && !LEAD_CORE_KEYS.includes(field.name))?.value,
      );

    const name = form.name.trim();
    // A form with its own email or phone field (a "work_email") still makes a lead that merges by it.
    const otherEmail = typed('email').trim().toLowerCase();
    const email =
      form.email.trim().toLowerCase() || (EMAIL_PATTERN.test(otherEmail) ? otherEmail : '');
    const otherPhone = typed('tel').trim();
    const phone = form.phone
      ? this.messages.normalizePhone(project, form.phone)
      : otherPhone
        ? this.messages.normalizePhone(project, otherPhone)
        : null;
    const message = form.message.trim();
    const fieldErrors: Record<string, string[]> = {};

    if (name.length > 100) {
      fieldErrors.name = ['Keep your name under 100 characters.'];
    }
    if (email && !EMAIL_PATTERN.test(email)) {
      fieldErrors.email = ['Enter a valid email address.'];
    }
    if (form.phone && !phone) {
      fieldErrors.phone = ['Enter a valid phone number.'];
    }
    if (message.length > 5000) {
      fieldErrors.message = ['Keep your message under 5,000 characters.'];
    }
    if (rules.phone === 'required' && !phone) {
      (fieldErrors.phone ??= []).push('Phone number is required.');
    }
    if (rules.message === 'required' && !message) {
      (fieldErrors.message ??= []).push('Message is required.');
    }
    if (input.fields === 'declared') {
      for (const field of rules.fields ?? []) {
        const value = form.fields[field.name];
        if (field.required && !(value !== undefined && isFilled(value))) {
          (fieldErrors[field.name] ??= []).push(`${field.label} is required.`);
        }
        if (
          field.type === 'email' &&
          field.name !== 'email' &&
          typeof value === 'string' &&
          value.trim() &&
          !EMAIL_PATTERN.test(value.trim())
        ) {
          (fieldErrors[field.name] ??= []).push('Enter a valid email address.');
        }
      }
    }
    // LF0.2: any one filled field makes a lead.
    if (!name && !email && !phone && !message && fields.length === 0) {
      (fieldErrors.form ??= []).push('Fill in at least one field.');
    }
    if (Object.keys(fieldErrors).length > 0) {
      return {
        ok: false,
        status: 422,
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Please fix the highlighted fields.',
          details: { fieldErrors },
        },
      };
    }

    // More than 3 URLs across the answers is dropped rather than rejected (B11.1.4).
    const answers = [
      message,
      ...fields.filter((field) => field.name !== 'message').map((field) => textOf(field.value)),
    ];
    const urlCount = answers.reduce(
      (count, text) => count + (text.match(/https?:\/\//g) ?? []).length,
      0,
    );
    if (urlCount > MAX_MESSAGE_URLS) {
      this.logger.warn(`form_ingestion.dropped_link_spam projectId=${project.id}`);
      return { ok: true };
    }

    const refused = input.beforeSave ? await input.beforeSave() : null;
    if (refused) {
      return { ok: false, status: refused.code === 'RATE_LIMITED' ? 429 : 422, error: refused };
    }

    const submission = {
      formKey: form.formKey,
      name,
      email: email || null,
      phone,
      // DY4.2: keys pasted into a contact form are cut before the message is stored (or emailed).
      message: message ? scrubSecrets(message).text : null,
      fields,
    };
    // The Leads tab keeps every message; someone the owner marked as spam is kept quietly (no alert, no email).
    const lead = await this.contacts.ingest(project, { ...submission, origin: input.origin });
    if (!lead.spam) {
      await this.messages.deliver(project, {
        ...submission,
        contactId: lead.contactId,
        ...(input.origin ? { origin: input.origin } : {}),
      });
      // ANALYTICS-SEO-PLAN AS2.6: the lead counts with the source of the visit it came from. Outside sites have no
      // visits here, so only our hosts count it.
      if (!input.origin && isCountedAgent(input.userAgent)) {
        await this.analytics
          .action({ projectId: project.id, ip, ua: input.userAgent }, 'lead')
          .catch(() => undefined);
      }
    }
    return { ok: true };
  }
}

function fail(status: number, code: string, message: string): FormSubmitResult {
  return { ok: false, status, error: { code, message } };
}
