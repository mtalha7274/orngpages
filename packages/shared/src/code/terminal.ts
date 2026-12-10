import { z } from 'zod';

/**
 * OPEN-SOURCE-PLAN OS5: the builder's Terminal (self-hosted). The folder sync's last result, as the backend's
 * `ProjectFolderSync` reports it.
 */
export const TerminalSyncStatusSchema = z.object({
  state: z.enum(['idle', 'saved', 'refused', 'conflict', 'busy', 'error']),
  at: z.string().nullable(),
  message: z.string().nullable(),
  paths: z.array(z.string()),
  diagnostics: z.array(
    z.object({
      file: z.string().nullable(),
      line: z.number().nullable(),
      column: z.number().nullable(),
      message: z.string(),
    }),
  ),
});
export type TerminalSyncStatus = z.infer<typeof TerminalSyncStatusSchema>;

/** `POST /projects/:id/terminal`: the terminal runs; `url` is the iframe's one-time link (a minute, one use). */
export const TerminalOpenResponseSchema = z.object({
  url: z.string(),
  /** The project's folder on the machine the app runs on. */
  folder: z.string(),
  status: TerminalSyncStatusSchema,
});
export type TerminalOpenResponse = z.infer<typeof TerminalOpenResponseSchema>;

/** `GET /projects/:id/terminal`. */
export const TerminalStatusResponseSchema = z.object({
  running: z.boolean(),
  folder: z.string(),
  status: TerminalSyncStatusSchema.nullable(),
});
export type TerminalStatusResponse = z.infer<typeof TerminalStatusResponseSchema>;
