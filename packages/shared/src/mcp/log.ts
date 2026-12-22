import { z } from 'zod';
import { DetailFieldSchema, MAX_DETAIL_FIELDS } from '../agent/details';
import {
  MAX_IMAGE_ATTACHMENTS,
  MAX_TEXT_ATTACHMENTS,
  MAX_TEXT_FILE_CHARS,
} from '../agent/text-attachment';
import { SOURCE_REF_RE } from '../code/content-edit';
import { ChangeFactsSchema } from './change-words';

/**
 * MCP-FIRST-PLAN MF4: a project's shared log. What the owner's connected AI says and does, the owner's messages to
 * it, its questions (cards), and the handoff note the next AI starts from. Its own table, apart from our builder's
 * chats, so our agent stays byte-identical.
 */

export const LOG_AUTHORS = ['OWNER', 'APP', 'SYSTEM'] as const;
export type LogAuthor = (typeof LOG_AUTHORS)[number];

/**
 * `MESSAGE`: the owner's or the app's message. `REQUEST`: what the owner asked the app in its own chat, recorded by
 * the app. `PROGRESS`: the app saying where it is. `ACTIVITY`: what its tools did (written by us). `NOTE`: a handoff
 * note. `CARD`: a question or a secret request. `ANSWER`: the owner's answer to a card.
 */
export const LOG_KINDS = [
  'MESSAGE',
  'REQUEST',
  'PROGRESS',
  'ACTIVITY',
  'NOTE',
  'CARD',
  'ANSWER',
] as const;
export type LogKind = (typeof LOG_KINDS)[number];

/** MF4 5.2: the most one entry holds. */
export const LOG_TEXT_MAX = 8_000;
/** MF4 5.3: the most one `post_message` or owner message holds. */
export const LOG_MESSAGE_MAX = 4_000;
/** MF4 5.6: the entries since the latest note pass this many characters (about 10,000 tokens): a note is due. */
export const LOG_COMPACTION_CHARS = 40_000;
/** MF4 5.6: past this, `get_handoff` trims on its own (no AI) and asks for a note again. */
export const LOG_TRIM_CHARS = 120_000;
/** MF4 5.3: `get_handoff` sends the newest entries up to this many characters; older ones are counted. */
export const LOG_HANDOFF_CHARS = 30_000;
/** MF4 5.7: open cards on one project at a time. */
export const LOG_OPEN_CARDS_MAX = 5;
/** MF4 5.7: entries a project takes in a day from its apps (stops a runaway loop). */
export const LOG_DAILY_MAX = 2_000;
/** MF4 5.5: calls from one connection this close together are one activity entry. */
export const LOG_MERGE_MS = 2 * 60_000;
/** MF4 5.5: a connection that changes the site this long without telling the owner is reminded to. */
export const LOG_UNREPORTED_MS = 10 * 60_000;
/** MF4.9: an app whose last call on the project is this recent is shown as working (until it posts a reply). */
export const LOG_WORKING_MS = 5 * 60_000;
/**
 * MF4.15: calls within `LOG_WORKING_MS` after a reply (a last check, a small fix) are a tail of the work it reported:
 * shown as working only this long after each, then done, not "last active".
 */
export const LOG_AFTER_REPLY_MS = 60_000;

/** MF4 5.3: the handoff note, in parts, each with its own limit. */
export const HandoffNoteSchema = z.object({
  goal: z.string().trim().min(1).max(1_000).describe('What the owner wants the site to be.'),
  done: z.string().trim().max(4_000).describe('What is built and working.'),
  decisions: z
    .string()
    .trim()
    .max(3_000)
    .default('')
    .describe('What the owner decided, so it is not asked again.'),
  openRequests: z.string().trim().max(2_000).default('').describe('Asked for, not done yet.'),
  nextSteps: z.string().trim().max(2_000).default('').describe('What to do next, in order.'),
  avoid: z
    .string()
    .trim()
    .max(1_000)
    .default('')
    .describe('What the owner disliked, and what failed.'),
});
export type HandoffNote = z.infer<typeof HandoffNoteSchema>;

export const HANDOFF_PARTS: readonly { key: keyof HandoffNote; heading: string }[] = [
  { key: 'goal', heading: 'Goal' },
  { key: 'done', heading: 'Done' },
  { key: 'decisions', heading: 'Decisions' },
  { key: 'openRequests', heading: 'Open requests' },
  { key: 'nextSteps', heading: 'Next steps' },
  { key: 'avoid', heading: 'Avoid' },
];

/** The note as Markdown, for the log, the export and the next AI. */
export function handoffNoteMarkdown(note: HandoffNote): string {
  return HANDOFF_PARTS.filter((part) => note[part.key].trim().length > 0)
    .map((part) => `**${part.heading}**\n${note[part.key].trim()}`)
    .join('\n\n');
}

/** One thing a tool did, inside an `ACTIVITY` entry. */
export const ActivityStepSchema = z.object({
  tool: z.string(),
  /** In plain words, past tense: "Changed 2 files", "Checked", "Published". */
  label: z.string(),
  at: z.string(),
  paths: z.array(z.string()).optional(),
  /** The saved change, for Undo from the log (the history panel's revert). */
  versionId: z.string().optional(),
  /** MF11.6: what the saved change touched, for the card's words. */
  changes: ChangeFactsSchema.optional(),
});
export type ActivityStep = z.infer<typeof ActivityStepSchema>;

/** Tools whose steps change files: their steps are summed as "Changed N files". */
export const FILE_TOOLS: ReadonlySet<string> = new Set([
  'write_file',
  'edit_file',
  'apply_changes',
  'delete_file',
]);

/**
 * "Read 12 files · Changed 4 files · Checked · Published": what an activity entry says, and (MF4.11) the log's one line
 * for all the work on a request, from every step in it.
 */
export function activityText(data: { steps: readonly ActivityStep[]; reads?: number }): string {
  const parts: string[] = [];
  if (data.reads && data.reads > 0) {
    parts.push(`Read ${data.reads} ${data.reads === 1 ? 'file' : 'files'}`);
  }
  const fileSteps = data.steps.filter((step) => FILE_TOOLS.has(step.tool));
  if (fileSteps.length > 0) {
    const count = Math.max(new Set(fileSteps.flatMap((step) => step.paths ?? [])).size, 1);
    parts.push(`Changed ${count} ${count === 1 ? 'file' : 'files'}`);
  }
  for (const step of data.steps) {
    if (FILE_TOOLS.has(step.tool)) continue;
    if (!parts.includes(step.label)) parts.push(step.label);
  }
  return parts.join(' · ');
}

/** MF11.7: a card's picture, after the work: the page that changed last, at desktop width (640×400 WebP). */
export interface LogPicture {
  url: string;
  /** The page shown ("/pricing"). */
  path: string;
  /** The saved change it shows the site after. */
  versionId: string;
  at: string;
}

/** MF11.7: a project keeps the newest this many card pictures. */
export const LOG_PICTURES_KEPT = 50;

export interface ActivityData {
  /** MF11.7: on the latest entry of a stretch of work, once it's rendered. */
  picture?: LogPicture;
  steps: ActivityStep[];
  /** Files read since the previous entry ("Read 12 files"), folded in rather than logged one by one. */
  reads?: number;
  /** When the latest step happened (for merging). */
  lastAt: string;
}

/** A card the app asked the owner to fill in (`ask_owner`, the chat's `request_details` form). */
export const DetailsCardSchema = z.object({
  card: z.literal('details'),
  title: z.string(),
  intro: z.string().nullable(),
  fields: z.array(DetailFieldSchema).min(1).max(MAX_DETAIL_FIELDS),
  answer: z.enum(['saved', 'skipped']).nullable(),
});
/** A secret an app asked for (the MCP `request_secret`, removed after OpenAI's review on 2026-12-10; old cards still answer). The value goes straight to encrypted storage; the app sees only its name. */
export const SecretCardSchema = z.object({
  card: z.literal('secret'),
  name: z.string(),
  group: z.string().nullable(),
  description: z.string(),
  answer: z.enum(['saved', 'skipped']).nullable(),
});
/**
 * EXTERNAL-BACKEND-PLAN EB4.3: a change to the owner's Supabase that waits for their yes. Only the owner answers, on
 * our own page (`backend/changes/:id/answer`); the change itself is read from there, so the card can't go stale.
 */
export const ApprovalCardSchema = z.object({
  card: z.literal('approval'),
  changeId: z.uuid(),
  title: z.string(),
  risks: z.array(z.string()),
  expiresAt: z.string(),
  answer: z.enum(['approved', 'declined', 'expired']).nullable(),
});
export const LogCardSchema = z.discriminatedUnion('card', [
  DetailsCardSchema,
  SecretCardSchema,
  ApprovalCardSchema,
]);
export type LogCard = z.infer<typeof LogCardSchema>;

/** One entry as the owner's dashboard shows it (`GET /projects/:id/log`). */
export interface LogEntryDto {
  id: string;
  author: LogAuthor;
  kind: LogKind;
  /** The app's name at the time (for an app's entries), or "Previous owner" on a moved project's note. */
  clientName: string | null;
  text: string;
  data: Record<string, unknown>;
  /** Owner messages and answers: when an app read it, and which. */
  readAt: string | null;
  readBy: string | null;
  createdAt: string;
  /** TEAMS-PLAN TM3: the name of the person the project is shared with who wrote it or made the change; absent for
   * the owner's own entries and the apps'. */
  actorName?: string | null;
}

export interface LogPageDto {
  /** Oldest first. */
  entries: LogEntryDto[];
  /** Pass as `before` for older entries; null when there are none. */
  before: string | null;
  /** The apps connected to this project now, newest first. */
  connections: { grantId: string; clientName: string; lastUsedAt: string | null }[];
  /**
   * MF4.9, MF4.14: each app at work on the project now, or quiet since (its latest call within `LOG_RECENT_MS`, no
   * reply since), the most recent first.
   */
  working?: LogWorking[];
  /** MF11.8: the saved changes on this page's cards that were undone since. */
  undone?: string[];
  /** TEAMS-PLAN TM7: the live deployment (null when unpublished), so a member's publish card offers Undo only while
   * its version is still the one live. */
  liveDeploymentId?: string | null;
  /** TEAMS-PLAN TM7.3: the project is shared with someone, so the timeline shows even where connecting an AI doesn't. */
  team?: boolean;
  /** YA1.2: the attachments of this page's messages. */
  attachments?: LogAttachmentDto[];
}

/** MF4.9: what the owner sees while their AI works: who, since when, and what it's doing now in plain words. */
export interface LogWorking {
  clientName: string;
  /** When this stretch of work began (its first call after a pause or a reply). */
  since: string;
  /** Its latest call. */
  lastAt: string;
  /** "Reading the site", "Changing files", "Checking the site". */
  doing: string;
  /** Shown as working until then, unless it calls again: 5 minutes after a call, 1 after a reply (MF4.15). */
  until?: string;
}

/** MF4.9: an app that went quiet without replying (it may work on its own side: tests, a long think) is shown with
 * its last step this long, then not at all. */
export const LOG_RECENT_MS = 30 * 60_000;

/**
 * MF4.9: `working` while its calls keep coming; `quiet` when it went silent without replying (we can't see work on its
 * own side, so the owner reads when it last did something here); `done` after a reply, a message check that found
 * nothing and a minute's silence, or half an hour.
 */
export function workingState(
  working: LogWorking | null | undefined,
  now: number,
): 'working' | 'quiet' | 'done' {
  if (!working) return 'done';
  const lastAt = Date.parse(working.lastAt);
  const until = working.until ? Date.parse(working.until) : lastAt + LOG_WORKING_MS;
  if (now <= until) return 'working';
  // Calls just after a reply (MF4.15): when they stop, it's done.
  if (until - lastAt < LOG_WORKING_MS) return 'done';
  return now - lastAt <= LOG_RECENT_MS ? 'quiet' : 'done';
}

/** MF4.9: whether the app still counts as working at `now`. */
export function stillWorking(working: LogWorking | null | undefined, now: number): boolean {
  return workingState(working, now) === 'working';
}

/**
 * YOUR-AI-PLAN YA1.1: what a message points at. `element` and `section`: something picked in the preview (Select's
 * "Ask AI"), with where its code is and the code version the preview showed, so the AI can tell when it changed since;
 * `file`: a file (and lines) from the Code view; `check`: a publish or SEO check's finding.
 */
const refText = (max: number) => z.string().trim().max(max);
const SourceSchema = z.string().max(300).regex(SOURCE_REF_RE);
export const LogRefSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('element'),
    pagePath: refText(300),
    sectionId: z.string().min(1).max(80),
    label: refText(120),
    kind: z.string().max(20).optional(),
    tag: z.string().max(20).optional(),
    source: SourceSchema.optional(),
    iteration: z.number().int().nonnegative().max(500).optional(),
    text: refText(300).optional(),
    href: refText(500).optional(),
    src: refText(500).optional(),
    versionId: z.uuid().nullable().optional(),
  }),
  z.object({
    type: z.literal('section'),
    pagePath: refText(300),
    sectionId: z.string().min(1).max(80),
    label: refText(120),
    source: SourceSchema.optional(),
    versionId: z.uuid().nullable().optional(),
  }),
  z.object({
    type: z.literal('file'),
    path: z.string().min(1).max(300),
    startLine: z.number().int().positive().max(100_000).optional(),
    endLine: z.number().int().positive().max(100_000).optional(),
    versionId: z.uuid().nullable().optional(),
  }),
  z.object({
    type: z.literal('check'),
    label: refText(200),
    detail: refText(1_000),
  }),
]);
export type LogRef = z.infer<typeof LogRefSchema>;

/** YA1.1: references one message carries. */
export const LOG_REFS_MAX = 10;

/** YA1.1: a reference's chip label ("Hero: “Clean pools”", "src/pages/Home.tsx:12-20"). */
export function logRefLabel(ref: LogRef): string {
  switch (ref.type) {
    case 'element':
    case 'section':
      return ref.label;
    case 'file':
      return ref.startLine
        ? `${ref.path}:${ref.startLine}${ref.endLine && ref.endLine !== ref.startLine ? `-${ref.endLine}` : ''}`
        : ref.path;
    case 'check':
      return ref.label;
    default:
      return unknownRef(ref);
  }
}

/** YA1.1: whether two references point at the same thing (the composer keeps one of each). */
export function sameLogRef(a: LogRef, b: LogRef): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'element':
    case 'section': {
      const other = b as typeof a;
      return (
        a.sectionId === other.sectionId &&
        a.pagePath === other.pagePath &&
        a.source === other.source &&
        (a.type === 'section' ||
          a.iteration === (other as typeof a & { type: 'element' }).iteration)
      );
    }
    case 'file': {
      const other = b as typeof a;
      return (
        a.path === other.path && a.startLine === other.startLine && a.endLine === other.endLine
      );
    }
    case 'check':
      return a.label === (b as typeof a).label && a.detail === (b as typeof a).detail;
    default:
      return unknownRef(a);
  }
}

/** Every reference type is handled above; a new one fails to compile here until it is. */
function unknownRef(ref: never): never {
  throw new Error(`Unknown log reference type: ${(ref as { type: string }).type}`);
}

/** YA1.2: images one message carries (the chat's limit, CHAT-ATTACHMENTS-PLAN FA0.4). */
export const LOG_IMAGE_ATTACHMENTS_MAX = MAX_IMAGE_ATTACHMENTS;
/** YA1.2: text files one message carries. */
export const LOG_TEXT_ATTACHMENTS_MAX = MAX_TEXT_ATTACHMENTS;
/** YA1.2: the image types a message takes (the chat's "Photos" picker). */
export const LOG_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** YA1.2: unsent uploads one person keeps on a project at once (drafts in several tabs, retries). */
export const LOG_UNSENT_ATTACHMENTS_MAX = 20;
/** YA1.3: an upload never sent goes after this long. */
export const LOG_ATTACHMENT_UNSENT_MS = 24 * 60 * 60_000;
/** YA1.3 (YA0.12): an attachment goes this long after the AI read its message, unless it was saved to the site. */
export const LOG_ATTACHMENT_AFTER_READ_DAYS = 30;
/** YA1.3 (YA0.12): an attachment whose message was never read goes this long after sending. */
export const LOG_ATTACHMENT_UNREAD_DAYS = 90;
/** YA1.2: the longest side of the copy the AI sees and the panel shows (Claude's own image limit). */
export const LOG_IMAGE_PREVIEW_PX = 1_568;

/** YA1.2: `POST /projects/:id/log/attachments`: a text file, read in the browser (the chat's FA rules). */
export const LogTextAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mediaType: z.string().min(1).max(100),
  text: z.string().min(1).max(MAX_TEXT_FILE_CHARS),
});
export type LogTextAttachmentInput = z.infer<typeof LogTextAttachmentSchema>;

/** YA1.2: an attachment as the dashboard shows it. */
export interface LogAttachmentDto {
  id: string;
  /** The message it went with; null while it waits in the composer. */
  entryId: string | null;
  kind: 'image' | 'text';
  name: string;
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  /** Text files: their length. */
  chars: number | null;
  /** YA1.4: saved to the site's images (YA0.5): that image, while it exists. */
  savedToSite: { assetId: string; url: string } | null;
  /** YA1.3: its file is gone (the message keeps its name). */
  expired: boolean;
  /** When it goes, once sent. */
  expiresAt: string | null;
}

/** `POST /projects/:id/log/messages`: the owner's message to their AI, with what it points at and its files (YA1.5). */
export const OwnerLogMessageSchema = z.object({
  text: z.string().trim().min(1).max(LOG_MESSAGE_MAX),
  refs: z.array(LogRefSchema).max(LOG_REFS_MAX).default([]),
  attachmentIds: z
    .array(z.uuid())
    .max(LOG_IMAGE_ATTACHMENTS_MAX + LOG_TEXT_ATTACHMENTS_MAX)
    .default([]),
});
export type OwnerLogMessage = z.input<typeof OwnerLogMessageSchema>;

/** YA1.5: what an owner message's `data` holds. */
export interface OwnerMessageData {
  refs?: LogRef[];
  attachmentIds?: string[];
  /** YA1.6: withdrawn before an AI read it. */
  withdrawnAt?: string;
}

/**
 * `POST /projects/:id/log/cards/:entryId/details`: the owner's answers from the question dock (one per field, in the
 * card's order, as in our chat: `dockedDetails`), or Skip.
 */
export const LogDetailsAnswerSchema = z.union([
  z.object({ skip: z.literal(true) }),
  z.object({ answers: z.array(z.string().max(2_000).nullable()).min(1).max(MAX_DETAIL_FIELDS) }),
]);
export type LogDetailsAnswer = z.infer<typeof LogDetailsAnswerSchema>;

/** `POST /projects/:id/log/cards/:entryId/secret`: after the value was saved (`PUT …/app/secrets/:name`), or Skip. */
export const LogSecretAnswerSchema = z.object({ answer: z.enum(['saved', 'skipped']) });
export type LogSecretAnswer = z.infer<typeof LogSecretAnswerSchema>;

/** MF4 5.4: what every tool result carries when the owner is waiting or a note is due. */
export interface OwnerHint {
  /**
   * MF4.14: how many messages and answers the owner left unread. OpenAI's app review (2026-12-10, guideline 6.4): no
   * message text in unrelated results; read_messages and get_handoff return it.
   */
  owner?: { unread: number; next: string };
  compactionDue?: true;
  reminder?: string;
}

/**
 * MF4 edge cases: text that looks like a key or token. `post_message` refuses it (keys go on the Secrets page). Known shapes,
 * plus long unbroken strings of letters and digits that look random.
 */
const KEY_SHAPES: readonly RegExp[] = [
  /\bsk-(?:live_|test_|proj-|ant-)?[A-Za-z0-9_-]{16,}/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

function looksRandom(word: string): boolean {
  if (word.length < 32 || !/^[A-Za-z0-9_+/=-]+$/.test(word)) return false;
  // Plain long words, paths and hex colours aren't keys: a key mixes upper, lower case and digits.
  const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(word)).length;
  return classes === 3;
}

export function looksLikeSecret(text: string): boolean {
  if (KEY_SHAPES.some((shape) => shape.test(text))) return true;
  return text.split(/[\s"'`()<>[\]{},;]+/).some(looksRandom);
}
