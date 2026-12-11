import { z } from 'zod';
export * from './settings';
export * from './access';
export * from './teams';
import { IntakeDraftSchema } from '../site-settings';
import { CapabilityIdSchema } from '../app/capabilities';
import { SharedAccessSchema } from './access';

const isoDateTime = z.iso.datetime({ offset: true });

export const ProjectStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'UNPUBLISHED']);

export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

/** BUILDER-QUALITY-PLAN BQ5.3: facts only the owner knows, which a built site leaves out until they give them. */
export const OWNER_FACTS = ['phone', 'hours', 'address'] as const;
export type OwnerFact = (typeof OWNER_FACTS)[number];

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  slug: z.string(),
  businessType: z.string().nullable(),
  /** Saved intake answers (possibly incomplete). */
  intakeAnswers: IntakeDraftSchema.default({}),
  status: ProjectStatusSchema,
  intakeCompletedAt: isoDateTime.nullable(),
  /** Incremented on every change set; 0 means no design has been applied yet. */
  contentVersion: z.number().int().nonnegative(),
  /** contentVersion of the live deployment, or null when never published. */
  liveContentVersion: z.number().int().nonnegative().nullable(),
  liveUrl: z.url().nullable(),
  customDomain: z.string().nullable(),
  publishedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  /** M1.5: a screenshot of the home page; null until one is taken (the UI shows a theme-coloured tile). */
  thumbnailUrl: z.url().nullable().optional(),
  /** The theme's primary and background colours, for that placeholder tile. */
  themeColors: z.object({ primary: z.string(), background: z.string() }).optional(),
  /** EXPERIENCE-PLAN U1.3: the style (theme preset) the site uses, if it's one of ours. */
  themePreset: z.string().nullable().optional(),
  /** CAPABILITIES-PLAN CB1: what's turned on beyond pages (Database, Users…); the project panel lists these. */
  capabilities: z.array(CapabilityIdSchema).default([]),
  /** BQ5.3: the owner facts the business details still lack, once the first build is done (none for an app). The
   * editor offers them as chips. */
  missingFacts: z.array(z.enum(OWNER_FACTS)).default([]),
  /** PROTOTYPE-QUALITY-PLAN PQ3: false until the first build has run (the preview shows a building canvas, never a
   * half-built site or a template). Missing means ready. */
  firstSiteReady: z.boolean().optional(),
  /** BUILDER-ENHANCEMENTS J10: a first build ran to its end and nothing of it saved; the canvas stays, with Continue.
   * Missing means no. */
  firstBuildStopped: z.boolean().optional(),
  /** CODE-EXPORT-PLAN CE9.2: the server offers the Code view and the download (`CODE_EXPORT_ENABLED`). Missing means
   * on. */
  codeView: z.boolean().optional(),
  /** OPEN-SOURCE-PLAN OS5: the builder offers the Terminal (self-hosted only). Missing means off. */
  terminal: z.boolean().optional(),
  /** TEAMS-PLAN TM1: the signed-in person's rights on a project someone else owns. Missing: they own it. */
  access: SharedAccessSchema.optional(),
});

export type Project = z.infer<typeof ProjectSchema>;

/** M1.2 / M2.4: a deleted site that can still be restored. */
export const DeletedProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  slug: z.string(),
  deletedAt: isoDateTime,
  /** After this, the site and everything in it is deleted for good. */
  restoreUntil: isoDateTime,
});
export type DeletedProject = z.infer<typeof DeletedProjectSchema>;

/** How long a deleted site can be restored. */
export const PROJECT_RESTORE_DAYS = 7;

export const ProjectListSchema = z.object({
  items: z.array(ProjectSchema),
  /** TEAMS-PLAN TM1: projects other people share with this person, each with its `access`. */
  shared: z.array(ProjectSchema).default([]),
  /** Sites deleted within the restore window, newest first. */
  deleted: z.array(DeletedProjectSchema).default([]),
  /** The account's site limit (`MAX_PROJECTS_PER_USER`); deleted sites don't count. */
  maxProjects: z.number().int().positive().optional(),
});

export type ProjectList = z.infer<typeof ProjectListSchema>;

export const CreateProjectRequestSchema = z.object({
  name: z.string().trim().max(80).optional(),
  /** OPEN-SOURCE-PLAN OS5: the project starts in the Terminal, so the builder opens at once (no first message). */
  startIn: z.enum(['terminal']).optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const CompleteIntakeResponseSchema = z.object({ ok: z.literal(true) });
export type CompleteIntakeResponse = z.infer<typeof CompleteIntakeResponseSchema>;
