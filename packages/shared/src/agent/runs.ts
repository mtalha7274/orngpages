import { z } from 'zod';
import { DetailsAnswerSchema } from './details';
import { SectionRefSchema } from './primitives';
import {
  MAX_TEXT_ATTACHMENTS,
  MAX_TEXT_FILES_CHARS,
  TextFileUploadSchema,
} from './text-attachment';

const isoDateTime = z.iso.datetime({ offset: true });

export const RunStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'AWAITING_APPROVAL',
  'COMPLETED',
  'FAILED',
  'ABORTED',
  'INTERRUPTED',
  'CANCELLED',
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const LIVE_RUN_STATUSES: readonly RunStatus[] = ['QUEUED', 'RUNNING', 'AWAITING_APPROVAL'];

/**
 * AI-SETTINGS-PLAN AM2: the model the owner picks in the chat. Fast is the default; Capable runs chat, build and
 * planner calls on a stronger model (`AI_MODEL_CAPABLE`) and costs more credits (credits follow the real AI cost).
 */
export const ModelTierSchema = z.enum(['fast', 'capable']);
export type ModelTier = z.infer<typeof ModelTierSchema>;

/** `POST /projects/:projectId/sessions/:sessionId/messages` (A5.1). */
export const SubmitMessageRequestSchema = z.object({
  message: z
    .object({
      /** Client-generated `UIMessage` id, so the optimistic bubble and the persisted row are the same message. */
      id: z.string().min(1).max(64),
      /** May be empty when the message carries images or files (FA1.5). */
      text: z.string().trim().max(4000),
      sectionRefs: z.array(SectionRefSchema).max(3).default([]),
      attachmentAssetIds: z.array(z.string().min(1)).max(4).default([]),
      /** CHAT-ATTACHMENTS-PLAN FA3.1: text files read in the browser; the server reads them again. */
      textFiles: z.array(TextFileUploadSchema).max(MAX_TEXT_ATTACHMENTS).default([]),
      optionId: z.string().min(1).nullable().default(null),
      /** APP-INTENT-PLAN AD10: a details form's answers, already saved (`POST …/details`); the AI reads them as data. */
      details: DetailsAnswerSchema.optional(),
      /** Display copies of the attachments (their asset URLs), so the owner's bubble shows the images. */
      files: z
        .array(
          z.object({ url: z.url(), mediaType: z.string().min(1), filename: z.string().optional() }),
        )
        .max(4)
        .default([]),
    })
    .superRefine((message, ctx) => {
      if (
        message.text.length === 0 &&
        message.attachmentAssetIds.length === 0 &&
        message.textFiles.length === 0 &&
        message.files.length === 0
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['text'],
          message: 'Write a message or attach something.',
        });
      }
      const chars = message.textFiles.reduce((sum, file) => sum + file.text.length, 0);
      if (chars > MAX_TEXT_FILES_CHARS) {
        ctx.addIssue({
          code: 'custom',
          path: ['textFiles'],
          message: 'These files are too long together.',
        });
      }
    }),
  idempotencyKey: z.string().min(1).max(100),
  /** IANA zone, e.g. "America/Chicago", for relative dates and today's date in the owner's own day. */
  clientTimezone: z.string().min(1).max(64),
  /** AM2: Fast unless the owner picked Capable. */
  tier: ModelTierSchema.default('fast'),
});
export type SubmitMessageRequest = z.input<typeof SubmitMessageRequestSchema>;

export const SubmitDispositionSchema = z.enum(['started', 'queued', 'steered']);
export type SubmitDisposition = z.infer<typeof SubmitDispositionSchema>;

export const SubmitMessageResponseSchema = z.object({
  runId: z.string().nullable(),
  disposition: SubmitDispositionSchema,
  queuePosition: z.number().int().nullable(),
});
export type SubmitMessageResponse = z.infer<typeof SubmitMessageResponseSchema>;

export const ApprovalRequestSchema = z.object({
  toolCallId: z.string().min(1),
  approved: z.boolean(),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const RunSummarySchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  status: RunStatusSchema,
  queuedAt: isoDateTime,
  startedAt: isoDateTime.nullable(),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

/** `GET /projects/:projectId/runs/active`: project-wide, for the working/queued dots in the chat list. */
export const ActiveRunsResponseSchema = z.object({
  running: RunSummarySchema.nullable(),
  queued: z.array(RunSummarySchema),
  awaitingApproval: z.array(RunSummarySchema),
});
export type ActiveRunsResponse = z.infer<typeof ActiveRunsResponseSchema>;

/** Error codes a run can fail with that the dashboard maps to friendly copy. */
export const RunErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
});
export type RunError = z.infer<typeof RunErrorSchema>;
