import { z } from 'zod';

const isoDateTime = z.iso.datetime({ offset: true });

export const SessionStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/** One chat ("window") in a project (AGENT-PLAN §2.1). */
export const AgentSessionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string(),
  status: SessionStatusSchema,
  lastActivityAt: isoDateTime,
  createdAt: isoDateTime,
  hasRunning: z.boolean(),
  hasQueued: z.boolean(),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

export const AgentSessionListSchema = z.object({ items: z.array(AgentSessionSchema) });
export type AgentSessionList = z.infer<typeof AgentSessionListSchema>;

export const ListSessionsQuerySchema = z.object({
  status: z.enum(['active', 'archived', 'all']).default('active'),
});

export const CreateSessionRequestSchema = z.object({
  title: z.string().trim().min(1).max(60).optional(),
});
export type CreateSessionRequest = z.input<typeof CreateSessionRequestSchema>;

export const UpdateSessionRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(60).optional(),
    archived: z.boolean().optional(),
  })
  .refine((value) => value.title !== undefined || value.archived !== undefined, {
    message: 'Nothing to update.',
  });
export type UpdateSessionRequest = z.input<typeof UpdateSessionRequestSchema>;
