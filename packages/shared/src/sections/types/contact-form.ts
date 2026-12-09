import { z } from 'zod';
import { defineSection } from '../define';
import { shortText } from '../primitives';

export const ContactFormContentSchema = z.object({
  heading: shortText(80),
  intro: shortText(240).optional(),
  /** Stable id for this form; submissions carry it so leads show which form they came from. */
  formKey: z.string().regex(/^[a-z0-9-]{3,40}$/, 'Use 3–40 lowercase letters, numbers or dashes'),
  fields: z
    .object({
      phone: z.enum(['required', 'optional', 'hidden']).default('optional'),
      message: z.enum(['required', 'optional']).default('required'),
    })
    .default({ phone: 'optional', message: 'required' }),
  submitLabel: shortText(30).default('Send message'),
  successMessage: shortText(160).default("Thanks! We'll be in touch soon."),
  /** B14.5.2: a short line of consent copy shown near the submit button — editable like any other content
   * field, via the AI. */
  consentText: shortText(200).default("We'll only use your details to respond to your request."),
});
export type ContactFormContent = z.infer<typeof ContactFormContentSchema>;

export const contactFormSection = defineSection({
  type: 'contact-form',
  label: 'Contact form',
  aiDescription:
    'A form visitors fill in to request a quote or ask a question. Every submission becomes a lead.',
  variants: {
    simple: { label: 'Simple', aiDescription: 'Just the form, centered.' },
    'with-details': {
      label: 'Form and details',
      aiDescription: 'The form next to phone, email and address.',
    },
  },
  defaultVariant: 'with-details',
  schema: ContactFormContentSchema,
  minPerPage: 0,
  maxPerPage: 2,
  position: 'any',
  defaultContent: () => ({
    heading: 'Get in touch',
    intro: "Tell us what you need and we'll get back to you.",
    formKey: 'contact',
    fields: { phone: 'optional' as const, message: 'required' as const },
    submitLabel: 'Send message',
    successMessage: "Thanks! We'll be in touch soon.",
    consentText: "We'll only use your details to respond to your request.",
  }),
});
