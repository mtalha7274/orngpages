import { z } from 'zod';
import { PlanItemSchema } from '../agent/data-parts';
import { DETAIL_FIELD_TYPES, MAX_DETAIL_FIELDS } from '../agent/details';
import { ThemePatchSchema } from '../page-editor';
import { SectionTypeSchema } from '../sections';
import { SeoSchema, SiteSettingsSchema } from '../site-settings';

/**
 * Every the AI tool call result (BACKEND-PLAN §7): tools return errors to the model instead of throwing, so
 * The AI can recover and explain what happened. Individual tool input/output schemas are added per-tool in
 * B9.2 alongside the tool catalogue itself.
 */
export const ToolErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().optional(),
});
export type ToolError = z.infer<typeof ToolErrorSchema>;

export const ToolFailureSchema = z.object({ ok: z.literal(false), error: ToolErrorSchema });
export type ToolFailure = z.infer<typeof ToolFailureSchema>;

/** Shape every *mutating* tool succeeds with (`update_section`, `add_section`, …). */
export const MutationSuccessSchema = z.object({
  ok: z.literal(true),
  summary: z.string(),
  changeSetId: z.string(),
  affectedSectionIds: z.array(z.string()),
});
export type MutationSuccess = z.infer<typeof MutationSuccessSchema>;

/** Every mutating tool's `reason` (B9.1.3: "pass `reason` on every mutating call") — a short first-person
 * note the AI gives for why she made the change, folded into the `ChangeSet` and changelog. */
const reason = z.string().trim().min(1).max(200).optional();
const sectionId = z.string().min(1);

export const GetPageOutlineInputSchema = z.object({});
export type GetPageOutlineInput = z.infer<typeof GetPageOutlineInputSchema>;

export const GetSectionInputSchema = z.object({ sectionId });
export type GetSectionInput = z.infer<typeof GetSectionInputSchema>;

export const ListRecentChangesInputSchema = z.object({
  limit: z.number().int().min(1).max(20).default(5),
});
export type ListRecentChangesInput = z.infer<typeof ListRecentChangesInputSchema>;

export const UpdateSectionInputSchema = z.object({
  sectionId,
  changes: z
    .array(z.object({ path: z.string().min(1), value: z.unknown() }))
    .min(1)
    .max(10),
  reason,
});
export type UpdateSectionInput = z.infer<typeof UpdateSectionInputSchema>;

export const ChangeSectionVariantInputSchema = z.object({
  sectionId,
  variant: z.string().min(1),
  reason,
});
export type ChangeSectionVariantInput = z.infer<typeof ChangeSectionVariantInputSchema>;

export const AddSectionInputSchema = z.object({
  type: SectionTypeSchema,
  variant: z.string().min(1),
  position: z.union([z.object({ after: sectionId }), z.literal('start'), z.literal('end')]),
  content: z.unknown(),
  reason,
});
export type AddSectionInput = z.infer<typeof AddSectionInputSchema>;

export const RemoveSectionInputSchema = z.object({ sectionId, reason });
export type RemoveSectionInput = z.infer<typeof RemoveSectionInputSchema>;

export const ReorderSectionsInputSchema = z.object({
  sectionIds: z.array(sectionId).min(1),
  reason,
});
export type ReorderSectionsInput = z.infer<typeof ReorderSectionsInputSchema>;

export const SetSectionVisibilityInputSchema = z.object({
  sectionId,
  visible: z.boolean(),
  reason,
});
export type SetSectionVisibilityInput = z.infer<typeof SetSectionVisibilityInputSchema>;

export const UpdateThemeInputSchema = z.object({ theme: ThemePatchSchema, reason });
export type UpdateThemeInput = z.infer<typeof UpdateThemeInputSchema>;

export const UpdateSiteSettingsInputSchema = z.object({
  // The tab icon is the owner's, set in project settings: the agent's tool stays as it was (its golden surface).
  settings: SiteSettingsSchema.omit({ favicon: true }).partial(),
  reason,
});
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInputSchema>;

export const UpdateSeoInputSchema = z.object({ seo: SeoSchema.partial(), reason });
export type UpdateSeoInput = z.infer<typeof UpdateSeoInputSchema>;

export const SearchStockPhotosInputSchema = z.object({
  query: z.string().trim().min(1).max(100),
  orientation: z.enum(['landscape', 'portrait', 'square']).optional(),
  /** CHAT-PANEL-PLAN CP3.5: show the owner the photos to pick from. Only when they asked to choose one. */
  showOwner: z.boolean().optional(),
  /** PLAN-MODE-PLAN PM9: how many photos (default 8, up to 24): one per product when adding many at once. */
  count: z.number().int().min(1).max(24).optional(),
});
export type SearchStockPhotosInput = z.infer<typeof SearchStockPhotosInputSchema>;

export const SetImageInputSchema = z.object({
  target: z.union([z.object({ sectionId, path: z.string().min(1) }), z.literal('logo')]),
  source: z.union([
    z.object({ assetId: z.string().min(1) }),
    z.object({ stockPhotoId: z.string().min(1) }),
  ]),
  reason,
});
export type SetImageInput = z.infer<typeof SetImageInputSchema>;

export const RevertChangeInputSchema = z.object({ changeSetId: z.string().min(1) });
export type RevertChangeInput = z.infer<typeof RevertChangeInputSchema>;

export const UpdateBrandNotesInputSchema = z.object({
  markdown: z.string().trim().min(1).max(2000),
});
export type UpdateBrandNotesInput = z.infer<typeof UpdateBrandNotesInputSchema>;

export const UpdateBusinessFactsInputSchema = z.object({
  markdown: z.string().trim().min(1).max(3000),
});
export type UpdateBusinessFactsInput = z.infer<typeof UpdateBusinessFactsInputSchema>;

export const PresentOptionsInputSchema = z
  .object({
    question: z.string().trim().min(1).max(200),
    options: z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().trim().min(1).max(80),
          recommended: z.boolean().optional(),
        }),
      )
      .min(2)
      .max(7),
    allowFreeText: z.boolean().default(false),
    /** The owner may pick several answers (up to 7 options); single-answer questions offer at most 5. */
    multiSelect: z.boolean().default(false),
  })
  .refine((input) => input.multiSelect || input.options.length <= 5, {
    message: 'A single-answer question offers at most 5 options; set multiSelect for up to 7.',
    path: ['options'],
  });
export type PresentOptionsInput = z.infer<typeof PresentOptionsInputSchema>;

/** APP-INTENT-PLAN AD9: a form for facts only the owner knows. Business details save to the settings without an AI
 * call (AD10). No password, key or card fields exist. */
export const RequestDetailsInputSchema = z
  .object({
    title: z.string().trim().min(1).max(80).describe('Short, e.g. "Your contact details".'),
    intro: z.string().trim().max(200).optional().describe('One line on why you ask.'),
    fields: z
      .array(
        z.object({
          key: z
            .string()
            .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/)
            .describe(
              'For a business detail use its name: phone, email, address, hours, serviceArea, tagline, bookingUrl, or a social network (instagram, facebook, tiktok, youtube, x, linkedin, yelp, google). Anything else: your own key, e.g. "pickupNotes".',
            ),
          label: z.string().trim().min(1).max(80).describe("In the owner's language."),
          type: z.enum(DETAIL_FIELD_TYPES),
          required: z.boolean().default(false),
          options: z
            .array(z.string().trim().min(1).max(60))
            .min(2)
            .max(8)
            .optional()
            .describe('choice only.'),
          prefill: z
            .string()
            .max(500)
            .optional()
            .describe('What you already know (business details are filled in for you).'),
          hint: z.string().trim().max(120).optional(),
        }),
      )
      .min(1)
      .max(MAX_DETAIL_FIELDS),
  })
  .refine((input) => new Set(input.fields.map((field) => field.key)).size === input.fields.length, {
    message: 'Each field needs its own key.',
    path: ['fields'],
  })
  .refine(
    (input) =>
      input.fields.every((field) => field.type !== 'choice' || (field.options?.length ?? 0) >= 2),
    {
      message: 'A choice field needs at least 2 options.',
      path: ['fields'],
    },
  );
export type RequestDetailsInput = z.infer<typeof RequestDetailsInputSchema>;

/** B10.6.1: no arguments — always reports the current project's state. */
export const GetPublishStatusInputSchema = z.object({});
export type GetPublishStatusInput = z.infer<typeof GetPublishStatusInputSchema>;

export const PublishSiteInputSchema = z.object({
  /** The owner has explicitly agreed to publish now, including any listed warnings (B10.6.2). */
  confirm: z
    .boolean()
    .default(false)
    .describe('True only when the owner has explicitly agreed to publish now, warnings included'),
});
export type PublishSiteInput = z.infer<typeof PublishSiteInputSchema>;

/** B12.6.1. */
export const StartDomainConnectionInputSchema = z.object({
  domain: z.string().trim().min(1),
});
export type StartDomainConnectionInput = z.infer<typeof StartDomainConnectionInputSchema>;

/** B12.6.2: no arguments — always reports the current project's domain connection. */
/** ANALYTICS-SEO-PLAN AS3.4: the live site's numbers, for "how many people visited?" and "where do leads come from?". */
export const GetAnalyticsInputSchema = z.object({
  range: z.enum(['today', '7d', '30d', '12m']).default('30d'),
});
export type GetAnalyticsInput = z.infer<typeof GetAnalyticsInputSchema>;

/** ANALYTICS-SEO-PLAN AS4.4: the SEO page's findings for the agent. */
export const SeoReviewInputSchema = z.object({});
export type SeoReviewInput = z.infer<typeof SeoReviewInputSchema>;

export const GetDomainStatusInputSchema = z.object({});
export type GetDomainStatusInput = z.infer<typeof GetDomainStatusInputSchema>;

/** Reads a web page the owner shared (a palette, a site they like, their old site). http(s) only. */
export const ReadLinkInputSchema = z.object({
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => /^https?:\/\//i.test(value), 'Must be an http(s) link'),
});
export type ReadLinkInput = z.infer<typeof ReadLinkInputSchema>;

/** CHAT-ATTACHMENTS-PLAN FA5.2: lines of a text file the owner attached in this chat. */
export const ReadAttachmentInputSchema = z.object({
  fileId: z.string().trim().min(1).max(200).describe('The file id from <attached-file id="…">'),
  fromLine: z.number().int().min(1).optional().describe('First line to read (1 if left out)'),
  toLine: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe('Last line to read (at most 400 lines a call)'),
});
export type ReadAttachmentInput = z.infer<typeof ReadAttachmentInputSchema>;

/** SITE-IMPORT-PLAN I4.4: rebuild from the owner's old website. */
export const ImportSiteInputSchema = z.object({ url: z.url().max(2048) });
export type ImportSiteInput = z.infer<typeof ImportSiteInputSchema>;

// ── Agent harness (AGENT-PLAN A1.7) ───────────────────────────────────────────────────────────────────────
/** `update_plan`: replaces the whole checklist each call, so marking progress is "send the list again". */
export const UpdatePlanInputSchema = z.object({
  items: z.array(PlanItemSchema).min(1).max(12),
});
export type UpdatePlanInput = z.infer<typeof UpdatePlanInputSchema>;

// ── Code sites (CODE-SITE-PLAN §5) ────────────────────────────────────────────────────────────────────────
const filePath = z.string().trim().min(1).max(200);
const pagePath = z.string().trim().min(1).max(100);
/** One plain-words line owners see in the chat and history: "Made the hero background dark blue". */
const summary = z.string().trim().min(1).max(160);

export const ListFilesInputSchema = z.object({});
export type ListFilesInput = z.infer<typeof ListFilesInputSchema>;

export const ReadFileInputSchema = z.object({
  path: filePath,
  /** 1-based first line to return. */
  offset: z.number().int().min(1).optional().describe('1-based first line to return'),
  limit: z.number().int().min(1).max(2000).optional(),
});
export type ReadFileInput = z.infer<typeof ReadFileInputSchema>;

const StringEditSchema = z.object({
  /** BQ9: may be left out when `oldText` is in exactly one file (a model fixing a line it just quoted left it out). */
  path: filePath
    .optional()
    .describe("The file's path (it may be left out only when oldText appears in exactly one file)"),
  /** Exact text currently in the file (copied from read_file, without line numbers). */
  oldText: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Exact text currently in the file, copied without line numbers (leave out with append)',
    ),
  newText: z.string().describe('What replaces it; must differ from oldText'),
  replaceAll: z.boolean().optional(),
  /** BUILDER-QUALITY-PLAN BQ1.6: add `newText` at the end of the file (created if missing); no `oldText`. */
  append: z
    .boolean()
    .optional()
    .describe('Add newText at the end of the file (created if missing), with no oldText'),
});

export const EditFilesInputSchema = z.object({
  edits: z.array(StringEditSchema).min(1).max(20),
  summary,
  reason,
});
export type EditFilesInput = z.infer<typeof EditFilesInputSchema>;

/** AI-COST-PLAN Q2.2: a rebuild writes many files as one change (one version, one Undo) in one call. */
export const WriteFilesInputSchema = z.object({
  files: z
    .array(z.object({ path: filePath, content: z.string().max(200_000) }))
    .min(1)
    .max(20),
  summary,
  reason,
});
export type WriteFilesInput = z.infer<typeof WriteFilesInputSchema>;

/** AI-COST-PLAN Q2: the quick and ask lanes hand a request that needs design work to the build lane. */
export const SwitchToBuildInputSchema = z.object({
  why: z.string().trim().min(1).max(200),
});
export type SwitchToBuildInput = z.infer<typeof SwitchToBuildInputSchema>;

export const DeleteFileInputSchema = z.object({ path: filePath, summary, reason });
export type DeleteFileInput = z.infer<typeof DeleteFileInputSchema>;

export const RenameFileInputSchema = z.object({ from: filePath, to: filePath, summary, reason });
export type RenameFileInput = z.infer<typeof RenameFileInputSchema>;

export const CheckSiteInputSchema = z.object({});
export type CheckSiteInput = z.infer<typeof CheckSiteInputSchema>;

/** AI-COST-PLAN Q3.2: the ready-made layouts of a section type, as code to adapt. */
/** FOLLOW-THROUGH-PLAN T5.1: `legal-page` is a privacy policy and terms of use page, not a section type. */
export const LayoutExamplesInputSchema = z.object({
  type: z.union([SectionTypeSchema, z.literal('legal-page')]),
});
export type LayoutExamplesInput = z.infer<typeof LayoutExamplesInputSchema>;

export const AddPageInputSchema = z.object({
  path: pagePath,
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional(),
  navLabel: z.string().trim().max(40).optional(),
  inNav: z.boolean().optional(),
  reason,
});
export type AddPageInput = z.infer<typeof AddPageInputSchema>;

export const RemovePageInputSchema = z.object({ path: pagePath, reason });
export type RemovePageInput = z.infer<typeof RemovePageInputSchema>;

export const UpdatePageSettingsInputSchema = z.object({
  path: pagePath,
  newPath: pagePath.optional(),
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(300).optional(),
  ogImage: z.string().url().optional(),
  navLabel: z.string().trim().max(40).optional(),
  inNav: z.boolean().optional(),
  reason,
});
export type UpdatePageSettingsInput = z.infer<typeof UpdatePageSettingsInputSchema>;

export const RevertVersionInputSchema = z.object({ versionId: z.string().min(1) });
export type RevertVersionInput = z.infer<typeof RevertVersionInputSchema>;
