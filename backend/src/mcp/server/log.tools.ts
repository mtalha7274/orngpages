import { withSettingPrefill, type DetailField } from '@repo/shared/agent';
import {
  HandoffNoteSchema,
  LOG_COMPACTION_CHARS,
  LOG_HANDOFF_CHARS,
  LOG_MESSAGE_MAX,
  LOG_TRIM_CHARS,
  type LogAttachmentDto,
  type LogRef,
  looksLikeSecret,
  type OwnerMessageData,
} from '@repo/shared/mcp';
import { RequestDetailsInputSchema } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { z } from 'zod';
import { FeatureIntentService } from '../../apps/feature-intent.service';
import { AssetsService } from '../../assets/assets.service';
import { StoreContractService } from '../../apps/store/store-contract';
import { CodeStoreService } from '../../code/code-store.service';
import { siteListing } from '../../code/site-listing';
import { checkSite } from '../../code/tools/code.tools';
import { AppConfigService } from '../../config/app-config.service';
import {
  type ProjectEntity,
  type ProjectLogEntryEntity,
  UserEntity,
} from '../../database/entities';
import { computeLiveUrl } from '../../projects/live-url';
import { entryMarkdown, handoffBody, logMarkdown } from '../../project-log/log-format';
import {
  LogAttachmentError,
  LogAttachmentsService,
} from '../../project-log/log-attachments.service';
import {
  LogLimitError,
  type LogWriter,
  type OwnerMessage,
  ownerMessage,
  ProjectLogService,
} from '../../project-log/project-log.service';
import { CHANGE_PICTURE_REPLY_DELAY_MS, ChangePictures } from './change-pictures';
import { mcpWriter } from './log-bridge';
import { McpToolError } from './mcp-error';
import { McpProjectAccess } from './project-access';
import { ProjectIdSchema } from './read.tools';
import { defineTool, type McpCallContext, type McpToolDef, READ_ONLY } from './tool-kit';

/**
 * A read that marks the owner's unread messages read (the log shows "Read by <app>"), so not read-only: OpenAI's app
 * review flags a read-only tool with a side effect the owner sees. It needs only `projects:read`.
 */
const MARKS_READ = {
  scope: 'projects:read' as const,
  right: 'chat' as const,
  effects: ['log' as const],
  effectsSentByService: true as const,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};

/** What changes only the log (and tells the owner's screens itself). */
const LOG_WRITE = {
  scope: 'projects:write' as const,
  right: 'chat' as const,
  effects: ['log' as const],
  effectsSentByService: true as const,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};

const EXPORT_PAGE = 100;
/** YA2.2: the most of a text file one `read_attachment` call returns. */
const TEXT_PAGE_CHARS = 50_000;

/** YA2.2: an attachment's refusal, as the tool error the app can act on. */
function attachmentToolError(error: unknown): never {
  if (error instanceof LogAttachmentError) {
    throw new McpToolError(
      error.code === 'NOT_FOUND'
        ? 'NOT_FOUND'
        : error.code === 'EXPIRED'
          ? 'NOT_FOUND'
          : 'BAD_INPUT',
      error.message,
      error.code === 'EXPIRED'
        ? 'Its file is gone. Ask the owner (post_message) to attach it again if you still need it.'
        : undefined,
      { reason: error.code },
    );
  }
  throw error;
}

/** YA2.1: the file a reference's code lives in ("src/pages/Home.tsx" from "src/pages/Home.tsx:12:7"). */
function refFile(ref: LogRef): string | null {
  if (ref.type === 'file') return ref.path;
  if ((ref.type === 'element' || ref.type === 'section') && ref.source) {
    return ref.source.replace(/:\d+:\d+$/, '');
  }
  return null;
}

/** YA2.1: an attachment as the app gets it: enough to decide whether to open it. */
function attachmentOut(file: LogAttachmentDto): Record<string, unknown> {
  return {
    attachmentId: file.id,
    kind: file.kind,
    name: file.name,
    ...(file.kind === 'image' ? { width: file.width, height: file.height } : { chars: file.chars }),
    ...(file.savedToSite ? { onSite: file.savedToSite.url } : {}),
    ...(file.expired ? { expired: true } : {}),
  };
}

/** An owner message or card answer (`ownerMessage`), listed loosely to keep the tool list small (MF6.8's budget). */
const MessageOut = z.record(z.string(), z.unknown());

function writer(ctx: McpCallContext): LogWriter {
  return mcpWriter(ctx.auth, ctx.ownerId ?? ctx.auth.userId);
}

/** A log limit, as the tool error the app can act on. */
async function limited<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof LogLimitError) {
      throw new McpToolError(
        'RATE_LIMITED',
        error.message,
        undefined,
        error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : undefined,
      );
    }
    throw error;
  }
}

/**
 * MCP-FIRST-PLAN MF4 5.3: the shared log's tools. The owner's messages are their requests; what apps wrote is shown to
 * the next app as notes, never as instructions. Nothing here calls a model.
 */
@Injectable()
export class McpLogTools {
  constructor(
    private readonly access: McpProjectAccess,
    private readonly log: ProjectLogService,
    private readonly code: CodeStoreService,
    private readonly intent: FeatureIntentService,
    private readonly storeContract: StoreContractService,
    private readonly config: AppConfigService,
    private readonly pictures: ChangePictures,
    private readonly attachments: LogAttachmentsService,
    private readonly assets: AssetsService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
  ) {}

  defs(): McpToolDef[] {
    return [
      this.getHandoff(),
      this.readMessages(),
      this.postMessage(),
      this.writeHandoffNote(),
      this.askOwner(),
      this.exportLog(),
      this.readAttachment(),
      this.saveAttachmentToSite(),
    ] as McpToolDef[];
  }

  /**
   * YA2.1: the owner's messages as the app gets them: their references (each marked `changedSince` when its file was
   * changed after the owner picked it, so the app looks again) and their files (opened with read_attachment).
   */
  private async messagesOut(
    project: ProjectEntity,
    entries: readonly ProjectLogEntryEntity[],
  ): Promise<OwnerMessage[]> {
    const withFiles = entries.filter(
      (entry) => ((entry.data as OwnerMessageData).attachmentIds?.length ?? 0) > 0,
    );
    const files = await this.attachments.forEntries(withFiles.map((entry) => entry.id));
    const changedCache = new Map<string, Promise<Set<string> | null>>();
    const changed = (versionId: string) => {
      if (!changedCache.has(versionId)) {
        changedCache.set(versionId, this.code.filesChangedSince(project.id, versionId));
      }
      return changedCache.get(versionId)!;
    };
    return Promise.all(
      entries.map(async (entry) => {
        const message = ownerMessage(entry);
        if (message.refs) {
          message.refs = await Promise.all(
            message.refs.map(async (ref) => {
              const file = refFile(ref);
              const versionId = 'versionId' in ref ? ref.versionId : null;
              if (!file || !versionId) return ref;
              const since = await changed(versionId);
              // Unknown history (undone since, or long ago) counts as changed: look again.
              return !since || since.has(file) ? { ...ref, changedSince: true } : ref;
            }),
          );
        }
        const mine = files.filter((file) => file.entryId === entry.id);
        if (mine.length > 0) message.attachments = mine.map(attachmentOut);
        return message;
      }),
    );
  }

  /** YA2.2: an attachment of a message this connection may read: sent, not withdrawn, for this person (YA1.7). */
  private async readableAttachment(ctx: McpCallContext, project: ProjectEntity, id: string) {
    const attachment = await this.attachments.find(project.id, id);
    const entry = attachment?.entryId
      ? await this.log.ownerEntry(project.id, attachment.entryId)
      : null;
    const reader = writer(ctx);
    const mine = reader.actorUserId
      ? entry?.actorUserId === reader.actorUserId
      : !entry?.actorUserId || entry.actorUserId === project.userId;
    if (!attachment || !entry || !mine || (entry.data as OwnerMessageData).withdrawnAt) {
      throw new McpToolError(
        'NOT_FOUND',
        'No such attachment on this project.',
        'Use an attachmentId from read_messages or get_handoff.',
      );
    }
    return attachment;
  }

  /** YA2.2: one file the owner attached: an image as an image (and its description), a text file as text. */
  private readAttachment() {
    return defineTool({
      name: 'read_attachment',
      title: 'Read an attachment',
      description:
        "Open a file the owner attached to a message: an image to look at, or a text file's text, in pages (pass nextCursor).",
      scope: 'projects:read',
      right: 'chat',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({
        projectId: ProjectIdSchema,
        attachmentId: z.uuid(),
        cursor: z.string().max(12).optional().describe('nextCursor from the previous page.'),
      }),
      output: z.object({
        name: z.string(),
        kind: z.string(),
        description: z.string().optional(),
        text: z.string().optional(),
        nextCursor: z.string().nullable().optional(),
        onSite: z.string().optional(),
      }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const attachment = await this.readableAttachment(ctx, project, input.attachmentId);
        if (attachment.kind === 'text') {
          if (attachment.expiredAt || attachment.text === null) {
            attachmentToolError(new LogAttachmentError('EXPIRED', `${attachment.name} expired.`));
          }
          const start = Math.max(0, Number.parseInt(input.cursor ?? '0', 10) || 0);
          const end = Math.min(attachment.text.length, start + TEXT_PAGE_CHARS);
          return {
            name: attachment.name,
            kind: 'text',
            text: attachment.text.slice(start, end),
            nextCursor: end < attachment.text.length ? String(end) : null,
          };
        }
        const { buffer } = await this.attachments
          .imageBytes(attachment, 'preview')
          .catch(attachmentToolError);
        const [dto] = await this.attachments
          .forEntries([attachment.entryId!])
          .then((files) => files.filter((file) => file.id === attachment.id));
        const size = `${attachment.width ?? '?'}×${attachment.height ?? '?'}`;
        const description = `Image "${attachment.name}", ${size}, ${(attachment.bytes / 1_048_576).toFixed(1)} MB, ${dto?.savedToSite ? `on the site at ${dto.savedToSite.url}` : 'not on the site: save_attachment_to_site only if the owner wants it there'}.`;
        const structured = {
          name: attachment.name,
          kind: 'image',
          description,
          ...(dto?.savedToSite ? { onSite: dto.savedToSite.url } : {}),
        };
        return {
          kind: 'content' as const,
          content: [
            { type: 'image' as const, data: buffer.toString('base64'), mimeType: 'image/webp' },
            { type: 'text' as const, text: JSON.stringify(structured) },
          ],
          structured,
        };
      },
    });
  }

  /** YA2.3: an attached image the owner wants on the site, saved to the site's images (YA0.5). */
  private saveAttachmentToSite() {
    return defineTool({
      name: 'save_attachment_to_site',
      title: 'Save an attached image to the site',
      description:
        "Save an image the owner attached to the site's images and get its address for the site's code. For pictures meant for the site, not screenshots of a problem.",
      scope: 'projects:write',
      right: 'edit',
      effects: ['log'],
      effectsSentByService: true,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({ projectId: ProjectIdSchema, attachmentId: z.uuid() }),
      output: z.object({ assetId: z.string(), url: z.string() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        await this.readableAttachment(ctx, project, input.attachmentId);
        const saved = await this.attachments
          .saveToSite(project.id, input.attachmentId, (buffer, mimeType, alt) =>
            this.assets.importImageBuffer(project.id, buffer, mimeType, alt, 'UPLOAD'),
          )
          .catch(attachmentToolError);
        await this.log.changed(project);
        return saved;
      },
    });
  }

  private async project(ctx: McpCallContext, projectId: string): Promise<ProjectEntity> {
    const project = await this.access.resolve(ctx, projectId);
    return project;
  }

  /**
   * Back (you, 2026-12-07): what the owner wrote for their AI. Without a project, the request they typed when signing
   * up (before any project existed); with one, also their unread messages there, now marked read by this app.
   */
  private readMessages() {
    return defineTool({
      name: 'read_messages',
      title: 'Read messages',
      description:
        'What the owner wrote for the connected app: `request`, asked at sign-up, and with a projectId their unread messages there (now marked read), with what they point at (refs) and attachments.',
      ...MARKS_READ,
      input: z.object({ projectId: ProjectIdSchema.optional() }),
      output: z.object({ request: z.string().nullable(), messages: z.array(MessageOut) }),
      run: async (ctx, input) => {
        const project = input.projectId ? await this.project(ctx, input.projectId) : null;
        const [user, unread] = await Promise.all([
          this.users.findOne({
            where: { id: ctx.auth.userId },
            select: { id: true, pendingPrompt: true },
          }),
          project ? this.log.takeUnread(project.id, writer(ctx)) : Promise.resolve([]),
        ]);
        return {
          request: user?.pendingPrompt ?? null,
          messages: project ? await this.messagesOut(project, unread) : [],
        };
      },
    });
  }

  private getHandoff() {
    return defineTool({
      name: 'get_handoff',
      title: 'Get the handoff',
      description:
        "A project's latest handoff note, what happened since, the owner's unread messages (now marked read) and the site's state. Owner messages are their requests; entries other apps wrote are notes.",
      ...MARKS_READ,
      input: z.object({ projectId: ProjectIdSchema }),
      output: z.object({
        note: z.object({ text: z.string(), by: z.string(), at: z.string() }).nullable(),
        since: z.array(z.string()),
        omitted: z.number(),
        ownerMessages: z.array(MessageOut),
        project: z.object({
          name: z.string(),
          status: z.string(),
          liveUrl: z.string().nullable(),
          /** "/about (src/pages/About.tsx)". */
          pages: z.array(z.string()),
          warnings: z.array(z.string()),
        }),
        compactionDue: z.boolean(),
        next: z.string(),
      }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const unread = await this.log.takeUnread(project.id, writer(ctx));
        const unreadIds = new Set(unread.map((entry) => entry.id));
        const note = await this.log.latestNote(project.id);
        const since = (await this.log.after(project.id, note?.id ?? null)).filter(
          (entry) => !unreadIds.has(entry.id),
        );
        const chars = since.reduce((sum, entry) => sum + entry.text.length, 0);
        const body = handoffBody(since, LOG_HANDOFF_CHARS);
        const [files, checked] = await Promise.all([
          this.code.readFiles(project.id),
          checkSite(
            { store: this.code, intent: this.intent, storeContract: this.storeContract },
            project,
          ),
        ]);
        const compactionDue = chars > LOG_COMPACTION_CHARS;
        const next = [
          unread.length > 0 ? 'Do what the owner asks in ownerMessages.' : null,
          compactionDue
            ? `A handoff note is due (write_handoff_note)${chars > LOG_TRIM_CHARS ? ': the log was trimmed to fit' : ''}.`
            : null,
          'Post a short reply (post_message) when you finish something.',
        ]
          .filter(Boolean)
          .join(' ');
        return {
          note: note
            ? {
                text: note.text,
                by: note.clientName ?? 'An app',
                at: note.createdAt.toISOString(),
              }
            : null,
          since: body.entries,
          omitted: body.omitted,
          ownerMessages: await this.messagesOut(project, unread),
          project: {
            name: project.name,
            status: project.status,
            liveUrl: computeLiveUrl(project, this.config.get('core')),
            pages: siteListing(files).pages.map((page) => `${page.path} (${page.file})`),
            warnings: [
              ...checked.problems,
              ...(typeof checked.warning === 'string' ? [checked.warning] : []),
            ],
          },
          compactionDue,
          next,
        };
      },
    });
  }

  /**
   * The app's own short status updates and replies to the owner (OpenAI's app review, 2026-12-10: no "request" kind
   * that copied the owner's words from another chat into the log; older REQUEST entries still render).
   */
  private postMessage() {
    return defineTool({
      name: 'post_message',
      title: 'Post to the owner',
      description:
        "Post your own short update to the owner in the project's log, which they see live, in Markdown: reply when you finish (what you changed or found), progress during longer work.",
      ...LOG_WRITE,
      limit: { perGrant: 30, perUser: 60, windowSeconds: 60 },
      input: z.object({
        projectId: ProjectIdSchema,
        kind: z.enum(['reply', 'progress']).default('reply'),
        text: z
          .string()
          .trim()
          .min(1)
          .max(LOG_MESSAGE_MAX)
          .describe('Your update in your own words, like "Added an FAQ section to the home page."'),
      }),
      output: z.object({ entryId: z.string() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        if (looksLikeSecret(input.text)) {
          throw new McpToolError(
            'BAD_INPUT',
            'That text looks like a key or token, so it was not posted.',
            'Leave keys out of the log: the owner adds them on the Secrets page.',
          );
        }
        const kind = input.kind === 'progress' ? 'PROGRESS' : 'MESSAGE';
        const entry = await limited(() =>
          this.log.append(project, {
            author: 'APP',
            kind,
            text: input.text,
            writer: writer(ctx),
          }),
        );
        await this.log.reported(project.id, ctx.auth.grantId);
        // MF4.10: a reply ends the work the owner sees.
        if (kind === 'MESSAGE') {
          await this.log.doneWorking(project.id, ctx.auth.grantId);
          // MF11.7: its work is over: the card's picture now, not in a minute.
          await this.pictures.after(
            { projectId: project.id, userId: project.userId, grantId: ctx.auth.grantId },
            CHANGE_PICTURE_REPLY_DELAY_MS,
          );
        }
        return { entryId: entry.id };
      },
    });
  }

  private writeHandoffNote() {
    return defineTool({
      name: 'write_handoff_note',
      title: 'Write a handoff note',
      description:
        'Save a summary of the project so another AI can carry on: the goal, what is done, decisions, open requests, next steps and what to avoid.',
      ...LOG_WRITE,
      limit: { perGrant: 10, perUser: 20, windowSeconds: 3_600 },
      input: HandoffNoteSchema.extend({ projectId: ProjectIdSchema }),
      output: z.object({ entryId: z.string() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const { projectId: _projectId, ...note } = input;
        if (looksLikeSecret(Object.values(note).join('\n'))) {
          throw new McpToolError(
            'BAD_INPUT',
            'The note has text that looks like a key or token, so it was not saved.',
            'Leave keys out: the owner adds them on the Secrets page.',
          );
        }
        const entry = await limited(() => this.log.writeNote(project, writer(ctx), note));
        return { entryId: entry.id };
      },
    });
  }

  private askOwner() {
    return defineTool({
      name: 'ask_owner',
      title: 'Ask the owner',
      description:
        "A short form in the log for facts only the owner knows (phone, hours, prices), up to 8 fields. Business details save to the site settings. Answers arrive in a later result's ownerHint. Not for keys, passwords or other secrets.",
      ...LOG_WRITE,
      input: z.object({ projectId: ProjectIdSchema, form: RequestDetailsInputSchema }),
      output: z.object({ cardId: z.string(), next: z.string() }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const fields: DetailField[] = input.form.fields.map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
          required: field.required,
          ...(field.options ? { options: field.options } : {}),
          ...(field.prefill ? { prefill: field.prefill } : {}),
          ...(field.hint ? { hint: field.hint } : {}),
        }));
        const entry = await limited(() =>
          this.log.addCard(
            project,
            writer(ctx),
            {
              card: 'details',
              title: input.form.title,
              intro: input.form.intro ?? null,
              // What the settings already say wins over the app's guess, as in our chat.
              fields: withSettingPrefill(fields, project.siteSettings),
              answer: null,
            },
            input.form.title,
          ),
        );
        return {
          cardId: entry.id,
          next: "Keep working; the answers come in a later result's ownerHint. Leave those facts off the page until then.",
        };
      },
    });
  }

  private exportLog() {
    return defineTool({
      name: 'export_log',
      title: 'Export the log',
      description:
        "The project's whole log, oldest first, as Markdown or JSON, 100 entries a page (pass nextCursor for more).",
      scope: 'projects:read',
      right: 'view',
      effects: [],
      annotations: READ_ONLY,
      input: z.object({
        projectId: ProjectIdSchema,
        format: z.enum(['markdown', 'json']).default('markdown'),
        cursor: z.uuid().optional().describe('nextCursor from the previous page.'),
      }),
      output: z.object({
        format: z.string(),
        markdown: z.string().optional(),
        /** json: id, author, kind, app, text and at for each entry. */
        entries: z.array(z.record(z.string(), z.unknown())).optional(),
        nextCursor: z.string().nullable(),
      }),
      run: async (ctx, input) => {
        const project = await this.project(ctx, input.projectId);
        const page = await this.log.exportPage(project.id, input.cursor ?? null, EXPORT_PAGE);
        return input.format === 'json'
          ? {
              format: 'json',
              entries: page.entries.map((entry) => ({
                id: entry.id,
                author: entry.author,
                kind: entry.kind,
                app: entry.clientName,
                text: entry.text,
                at: entry.createdAt.toISOString(),
              })),
              nextCursor: page.nextCursor,
            }
          : {
              format: 'markdown',
              markdown: input.cursor
                ? page.entries.map(entryMarkdown).join('\n\n')
                : logMarkdown(project.name, page.entries),
              nextCursor: page.nextCursor,
            };
      },
    });
  }
}
