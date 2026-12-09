import { z } from 'zod';

/** Error envelope returned by every API route (BACKEND-PLAN §5.4). */
export const ApiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;

/** `details` of a 422 VALIDATION_FAILED error: messages keyed by dotted field path (e.g. `contact.email`). */
export const ValidationErrorDetailsSchema = z.object({
  fieldErrors: z.record(z.string(), z.array(z.string())),
});
export type ValidationErrorDetails = z.infer<typeof ValidationErrorDetailsSchema>;
