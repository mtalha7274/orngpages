import {
  accessReportText,
  APP_DATA_PATH,
  APP_SCHEMA_PATH,
  AppSchemaSchema,
  isSampleMode,
  runAccessTests,
} from '@repo/shared/app';
import {
  BUILT_IN_REGION_ID,
  fileForRegionId,
  isRegionId,
  LAYOUT_PATH,
  SITE_MANIFEST_PATH,
  sectionIdForFile,
  STYLES_PATH,
} from '@repo/shared';
import type { AgentUIMessage, SectionRef, TextFileMeta } from '@repo/shared/agent';
import { intentBlock } from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  convertToModelMessages,
  type ModelMessage,
  type SystemModelMessage,
  type ToolSet,
  type UserContent,
} from 'ai';
import { DataSource, In, Repository } from 'typeorm';
import type { ResolvedModel } from '../../ai/model.factory';
import { attachmentToContentPart, describeAttachment } from '../../chat/context/attachments';
import { CodeStoreService, type FileEdit } from '../../code/code-store.service';
import { editedPaths, withDraft } from '../../code/tools/edit-drafts';
import { kitStylesFor } from '../../code/kit-styles';
import { siteOutline } from '../../code/site-outline';
import { AssetEntity, DeploymentEntity, type ProjectEntity } from '../../database/entities';
import { GENERIC_FALLBACK_MARKERS } from '../../code/placeholders';
import { AppDbService } from '../../apps/app-db.service';
import { moneyLine } from '../../apps/site-money';
import {
  appReferenceSampleText,
  appReferenceStoreText,
  appAiReferenceText,
  appReferenceText,
} from '../../code/app-reference';
import { RANKED_FILES_SHOWN, rankedFiles, rankPaths } from '../../code/ranked-files';
import { buildUsageIndex } from '../../code/usage-index';
import { backendModeOf } from '@repo/shared/backend';
import { AI_REQUEST_RE, hasStore, projectKind, usesAppData } from '../prompts/fragments';
import { BROWSER_APP_TEXT, NO_BACKEND_NOTE, supabaseText } from '../prompts/backend-text';
import { runtimeOf } from '../runner/backend-needs';
import { installFactsText, loadFirstBuildPrompt, loadSystemPrompt } from '../prompts/system-prompt';
import { usesTailwind } from '../../code/build/tailwind';
import { UI_COMPONENT_FILES, uiComponentsNote } from '../../code/ui-components';
import { APP_SCREEN_FILES } from '../../code/blocks/app-screens';
import { parseSourceRef } from '../../code/jsx-locate';
import { earlierToolInput, earlierToolOutput } from './earlier-turns';
import { estimatePromptTokens } from './token-budget';
import { estimateTokens } from '../../ai/estimate-tokens';
import { readManifest } from '../../code/tools/site-edits';
import { buildInputs } from '../../code/scaffold';
import { LANES, type Lane } from '../runner/lanes';
import { textOf } from '../runner/stages/shared';
import { attachedFilesBlock, earlierFilesLine } from '../attachments/attached-files';
import { TextAttachmentsService } from '../attachments/text-attachments.service';
import { AppConfigService } from '../../config/app-config.service';
import { PlanPricing } from '../../edition/ports';

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_FILE_MAX_CHARS = 6_000;
/** PRICING-PLAN P2.6: below this, a section/page job sees every file too (the site is small enough). */
const SCOPED_FILES_MIN_TOKENS = 8_000;
/** AI-COST-PLAN Q2.4: the build lane sees every site file while they fit in about this many tokens. */
const SITE_FILES_MAX_TOKENS = 15_000;
/** BUILDER-QUALITY-PLAN BQ2.2: app and mixed projects are 23–55k characters after their first build. */
const APP_FILES_MAX_TOKENS = 25_000;
/** BQ2.1: shown first when not every file fits: what every change touches or reads. */
const CORE_FILES = [
  SITE_MANIFEST_PATH,
  LAYOUT_PATH,
  STYLES_PATH,
  APP_SCHEMA_PATH,
  'app/auth.json',
  'app/actions.json',
  // AI-KEYS-PLAN AK3.2.
  'app/ai.json',
];
const TEXT_INDEX_MAX_CHARS = 6_000;
/** A JSX text node on one line: `>Get a free quote<`, in any language (AGENT-CONTEXT-PLAN AC2.4). */
const JSX_TEXT_RE = />([^<>{}\n]*\p{L}[^<>{}\n]*)</gu;
/** AC2.4: a paragraph on lines of its own between two tags. Code never gets here: no `;`, `=` or brackets. */
const JSX_PARAGRAPH_RE = />[ \t]*\n([^<>{}();=]*\p{L}[^<>{}();=]*?)\n[ \t]*</gu;
/** Longest text listed whole; a longer one is listed as its start, enough to find it in its file. */
const TEXT_INDEX_ITEM_MAX_CHARS = 120;

/**
 * Q2.3: the text on each section, exactly as written in its file. A wording change can then go straight to
 * `edit_files` with that text as `oldText`, without a `read_file` call first.
 */
/** BQ2.4: a long file the owner pointed into, shown as the lines around the element (up to `maxChars`) rather than
 * its first `maxChars`, which often stopped before the element (a 7.9k-character sign-in screen). */
export function excerptAround(content: string, line: number, maxChars: number): string {
  const lines = content.split('\n');
  let start = Math.min(Math.max(line - 1, 0), lines.length - 1);
  let end = start + 1;
  let size = lines[start]!.length + 1;
  while (start > 0 || end < lines.length) {
    const before = start > 0 ? lines[start - 1]!.length + 1 : Infinity;
    const after = end < lines.length ? lines[end]!.length + 1 : Infinity;
    // Grow downward twice as fast: the element's own JSX runs on below its first line.
    const grow =
      after !== Infinity && (end - line < 2 * (line - start) || before === Infinity)
        ? 'after'
        : 'before';
    const cost = grow === 'after' ? after : before;
    if (size + cost > maxChars) {
      break;
    }
    size += cost;
    if (grow === 'after') {
      end += 1;
    } else {
      start -= 1;
    }
  }
  return `… (lines ${start + 1}-${end} of ${lines.length}; read_file for the rest)\n${lines.slice(start, end).join('\n')}\n…`;
}

/** BQ2.3: which files the text list covers, in the order it's filled (app screens live in pages and components; the
 * shipped UI components hold no copy). */
function textIndexRank(path: string): number {
  if (path === LAYOUT_PATH) return 0;
  if (/^src\/sections\/[\w-]+\.tsx$/.test(path)) return 1;
  if (/^src\/pages\/(?:[\w-]+\/)*[\w-]+\.tsx$/.test(path)) return 2;
  if (/^src\/components\/(?!ui\/)(?:[\w-]+\/)*[\w-]+\.tsx$/.test(path)) return 3;
  return -1;
}

export function textIndex(files: ReadonlyMap<string, string>): string {
  const lines: string[] = [];
  const ordered = [...files]
    .filter(([path]) => textIndexRank(path) >= 0)
    .toSorted(([a], [b]) => textIndexRank(a) - textIndexRank(b) || a.localeCompare(b));
  for (const [path, source] of ordered) {
    const paragraphs = [...source.matchAll(JSX_PARAGRAPH_RE)].map((match) => {
      const rows = match[1]!
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      return rows.length > 1 ? `${rows[0]}…` : (rows[0] ?? '');
    });
    const texts = [
      ...new Set(
        [...[...source.matchAll(JSX_TEXT_RE)].map((match) => match[1]!.trim()), ...paragraphs]
          .filter((text) => text.length > 1)
          .map((text) =>
            text.length > TEXT_INDEX_ITEM_MAX_CHARS
              ? `${text.slice(0, TEXT_INDEX_ITEM_MAX_CHARS)}…`
              : text,
          ),
      ),
    ];
    if (texts.length > 0) {
      lines.push(`- ${path}: ${texts.map((text) => JSON.stringify(text)).join(' · ')}`);
    }
  }
  const block = lines.join('\n');
  return block.length > TEXT_INDEX_MAX_CHARS ? `${block.slice(0, TEXT_INDEX_MAX_CHARS)}…` : block;
}
/** Parts the model sees from past messages. Data parts (plan, steps, cards…) are UI-only; the tool parts carry
 * the substance. File parts are display copies of old attachments: only the current message's images are sent
 * (as before, B9.4.5), so an old upload the provider can't fetch never breaks a later run. */
const MODEL_PART_TYPES = new Set(['text', 'step-start']);
/** AGENT-CONTEXT-PLAN AC2: the chat lane's room for the files the owner's message names, in full. 6k rather than the
 * build lane's 15k: every call of the turn re-sends it, and a chat turn costs under a cent today. */
export const CHAT_FILES_MAX_TOKENS = 6_000;

/** A whole word or phrase in a lowercased message, in any language. */
function mentions(text: string, phrase: string): boolean {
  const escaped = phrase.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(text);
}

/**
 * AC2.1: the site's files the owner's message names: a page by its title or its path ("the about page"), a section
 * or component by its name ("the pricing table"). The shipped UI components hold no copy, so they're never named.
 * A message that names nothing (a greeting, a billing question) adds nothing (AC2.2).
 */
export function filesNamedIn(message: string, files: ReadonlyMap<string, string>): string[] {
  const text = message.toLowerCase();
  const named = new Set<string>();
  let pages: { path: string; file: string; title?: string }[] = [];
  try {
    pages = readManifest(files).pages;
  } catch {
    pages = [];
  }
  for (const page of pages) {
    const words = [page.title, page.path.split('/').findLast(Boolean)?.replaceAll('-', ' ')]
      .map((word) => word?.toLowerCase().trim() ?? '')
      .filter((word) => word.length > 3 && !word.startsWith(':'));
    if (files.has(page.file) && words.some((word) => mentions(text, word))) {
      named.add(page.file);
    }
  }
  for (const path of files.keys()) {
    if (!/^src\/(?:sections\/|pages\/|components\/(?!ui\/))(?:[\w-]+\/)*[\w-]+\.tsx$/.test(path))
      continue;
    const words = path
      .split('/')
      .at(-1)!
      .replace(/\.tsx$/, '')
      .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replaceAll(/[-_]/g, ' ')
      .toLowerCase();
    if (words.length > 3 && (mentions(text, words) || mentions(text, words.replaceAll(' ', '')))) {
      named.add(path);
    }
  }
  return [...named];
}

/** AC6: the most the owner's earlier requests may take. The chat is summarized between turns before it's reached. */
export const EARLIER_REQUESTS_MAX_TOKENS = 1_500;
/** One earlier request: a long paste keeps its start. */
const EARLIER_REQUEST_MAX_CHARS = 600;
export const EARLIER_REQUESTS_HEADING = '## Earlier requests in this chat';

/**
 * AGENT-CONTEXT-PLAN AC6: the owner's own words from turns after the chat summary but before the lane's window, oldest
 * first. Without them those turns were in neither, so "never use purple" from four small edits ago was gone.
 */
export function earlierRequests(history: AgentUIMessage[], windowRuns: number): string[] {
  const shown = new Set(lastRuns(history, windowRuns).map((message) => message.id));
  return history
    .filter((message) => message.role === 'user' && !shown.has(message.id))
    .map((message) =>
      message.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n')
        .trim(),
    )
    .filter(Boolean)
    .map((text) =>
      text.length > EARLIER_REQUEST_MAX_CHARS
        ? `${text.slice(0, EARLIER_REQUEST_MAX_CHARS)}…`
        : text,
    );
}

/** AC6.1–6.2: the block, oldest cut first past the cap. Between turns it only grows at its end, so the cached prompt
 * before it stays valid. */
export function earlierRequestsBlock(requests: readonly string[]): string {
  let kept = [...requests];
  const render = () => kept.map((text) => `- ${JSON.stringify(text)}`).join('\n');
  while (kept.length > 0 && estimateTokens(render()) > EARLIER_REQUESTS_MAX_TOKENS) {
    kept = kept.slice(1);
  }
  return kept.length > 0
    ? `${EARLIER_REQUESTS_HEADING}\nThe owner's own words from turns before the ones shown below, oldest first. They were handled unless the notes or the site say otherwise; the facts and preferences in them still hold.\n${render()}`
    : '';
}

/** The chat summary's heading: it changes when the chat is compacted, so the prompt cache stops before it. */
export const CHAT_NOTES_HEADING = '## Notes on this chat so far';

/**
 * An earlier turn's part without what the provider attached to it: OpenRouter keeps the model's reasoning on each
 * tool call (`callProviderMetadata.openrouter.reasoning_details`), and sent back with the history it was most of every
 * prompt: ~70k of a 95k-token question after a first build (2026-10-17). The current turn keeps its own reasoning.
 */
export function withoutProviderMetadata<T extends object>(part: T): T {
  if (!('callProviderMetadata' in part) && !('providerMetadata' in part)) return part;
  const {
    callProviderMetadata: _call,
    providerMetadata: _provider,
    ...rest
  } = part as T & {
    callProviderMetadata?: unknown;
    providerMetadata?: unknown;
  };
  return rest as T;
}

/** EN20: a component file's exported types and its function signatures, without the bodies. */
export function componentApi(source: string): string {
  // A one-line `export type X = ...;` ends on its own line; only a block type runs to the closing `}`.
  const types =
    source.match(
      /^export type [^\n]*;$|^export (?:interface|type) [^\n]*[{(]$[\s\S]*?^}[^\n]*$/gm,
    ) ?? [];
  const functions = (
    source.match(/^export (?:default )?function [\s\S]*?\)(?:: [^{]+)? \{$/gm) ?? []
  ).map((signature) => signature.replace(/ \{$/, ';'));
  return [...types, ...functions].join('\n');
}

export interface ContextInput {
  project: ProjectEntity;
  /** AI-COST-PLAN Q2: the lane decides the prompt addendum, how much history and which files are included. */
  lane: Lane;
  sessionId: string;
  /** Every message in the chat, oldest first. */
  history: AgentUIMessage[];
  /** The rolling summary standing in for messages up to `summaryThrough`, if the chat has been compacted. */
  summary: { text: string; throughCreatedAt: Date } | null;
  /** The message this run answers; `null` for a continuation run (after an approval). */
  trigger: AgentUIMessage | null;
  /** Extra notes for the model, appended to the final user turn (approval outcomes, read links…). */
  notes: string[];
  clientTimezone: string;
  tools: ToolSet;
  model: ResolvedModel;
  /** The run's input budget. Over it (after history compaction), the site outline shrinks to pages only
   * (B9.4.6); the system prompt and the message itself are never cut. */
  budgetTokens?: number;
  /** PRICING-PLAN P2.6: a section/page job in the build lane sees only the files it needs in full. */
  scope?: 'section' | 'redesign';
  /** BUILDER-ENHANCEMENTS EN14: a new project's one-reply first build gets its own small prompt. */
  firstBuild?: boolean;
  /** J3: the run's unsaved draft (a refused write, or one carried from the run before). The files are shown with it
   * applied, the project as the model's next edit is made against it, its files first. */
  draft?: FileEdit[];
}

export interface BuiltContext {
  instructions: SystemModelMessage[];
  messages: ModelMessage[];
  estimatedTokens: number;
  /** The chat messages that made it into `messages` (after the summary boundary), for compaction decisions. */
  includedHistory: AgentUIMessage[];
}

/** One line on the live theme, so a redesign knows what it's moving away from. */
export function themeSummary(files: ReadonlyMap<string, string>): string {
  try {
    const theme = JSON.parse(files.get('theme.json') ?? '{}') as {
      colors?: Record<string, string>;
      fonts?: { heading?: string; body?: string };
      radius?: string;
      buttonStyle?: string;
    };
    const colors = theme.colors ?? {};
    return `primary ${colors.primary}, background ${colors.background}, text ${colors.foreground}; fonts ${theme.fonts?.heading}/${theme.fonts?.body}; corners ${theme.radius}; buttons ${theme.buttonStyle}.`;
  } catch {
    return 'unknown (theme.json is unreadable).';
  }
}

function createdAt(message: AgentUIMessage): number {
  return Date.parse(message.metadata?.createdAt ?? '') || 0;
}

/** An attached image's bytes, sent with the call so the model's provider never fetches our storage itself (it
 * can't reach a dev MinIO on localhost, and its fetch can fail). Null when unreadable: the URL is sent instead. */
async function imageBytes(url: string): Promise<{ data: Uint8Array; mediaType: string } | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !mediaType.startsWith('image/')) {
      return null;
    }
    return { data: new Uint8Array(await response.arrayBuffer()), mediaType };
  } catch {
    return null;
  }
}

/** The newest `runs` turns of a history (a user message and its reply share a `runId`). */
export function lastRuns(history: AgentUIMessage[], runs: number): AgentUIMessage[] {
  const keys: string[] = [];
  for (const message of history) {
    const key = message.metadata?.runId ?? message.id;
    if (!keys.includes(key)) {
      keys.push(key);
    }
  }
  const kept = new Set(keys.slice(-runs));
  return history.filter((message) => kept.has(message.metadata?.runId ?? message.id));
}

/** Messages that belong in the model's view of the conversation. Cancelled messages never happened; queued
 * ones belong to a later run. */
export function selectHistory(
  history: AgentUIMessage[],
  trigger: AgentUIMessage | null,
  summaryThrough: Date | null,
): AgentUIMessage[] {
  const after = summaryThrough?.getTime() ?? Number.NEGATIVE_INFINITY;
  const before = trigger ? createdAt(trigger) : Number.POSITIVE_INFINITY;
  return history.filter((message) => {
    if (trigger && message.id === trigger.id) {
      return false;
    }
    const status = message.metadata?.status;
    if (status === 'cancelled' || status === 'queued') {
      return false;
    }
    const at = createdAt(message);
    return at > after && at <= before && (message.role === 'user' || message.role === 'assistant');
  });
}

/** The file a pointed-at section lives in: its source stamp, its section id, the file a region is named after
 * (CLEAN-APPS-PLAN CL5), or the Layout for a header/footer. */
function fileForRef(ref: SectionRef, files: ReadonlyMap<string, string>): string | undefined {
  const stamp = ref.source ? parseSourceRef(ref.source) : null;
  if (stamp && files.has(stamp.path)) {
    return stamp.path;
  }
  if (isRegionId(ref.sectionId)) {
    return fileForRegionId(files.keys(), ref.sectionId);
  }
  return (
    [...files.keys()].find((file) => sectionIdForFile(file) === ref.sectionId) ??
    [...files].find(([, text]) => text.includes(`data-section-id="${ref.sectionId}"`))?.[0] ??
    // A header or footer written straight into the Layout, tagged only in the preview.
    (['header', 'footer'].includes(ref.sectionId) && files.has(LAYOUT_PATH)
      ? LAYOUT_PATH
      : undefined)
  );
}

/**
 * A6.1: assembles the model's prompt. xAI caches the longest prefix it has seen, so the order runs from what never
 * changes to what changes every turn (see docs/how-the-ai-works.md):
 *
 * 1. the lane's system prompt (base + lane addendum) and tools: identical for every run in that lane
 * 2. the business facts (siteSettings + intake): change rarely
 * 3. this chat's compaction summary, if any: changes only on compaction
 * 4. the last few turns of the chat (per lane), oldest to newest
 * 5. the new user turn: everything that changes every run (site state, the site's files in the build lane,
 *    pointed parts, notes) lives here, after everything cacheable
 */
function safeJson(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? 'null') as unknown;
  } catch {
    return null;
  }
}

/** At most this many paths per line; the rest are counted. */
const MAX_NOTE_PATHS = 40;

function pathList(paths: readonly string[]): string {
  const shown = paths.slice(0, MAX_NOTE_PATHS).join(', ');
  return paths.length > MAX_NOTE_PATHS
    ? `${shown} and ${paths.length - MAX_NOTE_PATHS} more`
    : shown;
}

/** CODE-EXPORT-PLAN CE1.13.5 and CE1.11: what the owner locked, and what they edited by hand since this chat's last
 * turn. Each line only when it has paths. */
export function codeOwnershipLines(
  locked: readonly string[],
  handEdited: readonly string[],
): string[] {
  const edited = handEdited.filter((path) => !path.endsWith('.gitkeep'));
  return [
    // CE1.13.8 (eval 2026-11-05): it tried locked files anyway "since you asked directly", so the line says what to do.
    ...(locked.length > 0
      ? [
          `Locked by the owner, read-only for you: ${pathList(locked)}. Never try to edit these, even when asked, and keep using them where they're used. If the request needs one, say in one sentence what you'd change and ask the owner to unlock it in the Code view; do the rest of the request.`,
        ]
      : []),
    ...(edited.length > 0
      ? [
          `Since your last turn the owner edited by hand: ${pathList(edited)} (read them again before changing them)`,
        ]
      : []),
  ];
}

@Injectable()
export class AgentContextBuilder {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(AssetEntity) private readonly assets: Repository<AssetEntity>,
    private readonly code: CodeStoreService,
    private readonly appDb: AppDbService,
    private readonly textFiles: TextAttachmentsService,
    private readonly config: AppConfigService,
    private readonly pricing: PlanPricing,
  ) {}

  async build(input: ContextInput): Promise<BuiltContext> {
    const { project, trigger } = input;
    const sectionRefs: SectionRef[] = trigger?.metadata?.sectionRefs ?? [];
    const attachmentIds: string[] = trigger?.metadata?.attachmentAssetIds ?? [];
    const [saved, page, attachments, otherChats, handEdited, attached, earlierFiles] =
      await Promise.all([
        this.code.readFiles(project.id),
        this.publishState(project),
        attachmentIds.length > 0
          ? this.assets.find({
              where: {
                id: In(attachmentIds.filter((id) => UUID_RE.test(id))),
                projectId: project.id,
              },
            })
          : Promise.resolve([]),
        this.otherChatsActivity(project.id, input.sessionId),
        this.code.ownerEditedSince(project.id, input.sessionId),
        // CHAT-ATTACHMENTS-PLAN FA5.1: this message's text files, with their text.
        trigger && (trigger.metadata?.textFiles ?? []).length > 0
          ? this.textFiles.forMessage(trigger.id)
          : Promise.resolve([]),
        this.earlierFiles(input),
      ]);
    // J3: a first build that ended unsaved hands its draft to the next run. The model used to get only the draft's
    // paths and a pointer to read_file, which the one-reply build doesn't have, so it rewrote the schema blind and
    // broke four field names (the dating app's second run, 2026-11-09).
    const draft = input.draft ?? [];
    const files = draft.length > 0 ? withDraft(saved, draft) : saved;
    const draftPaths = draft.length > 0 ? editedPaths(draft).filter((path) => files.has(path)) : [];
    const codeNotes = codeOwnershipLines(project.codeLockedPaths ?? [], handEdited);

    const kind = projectKind(project);
    const styling = usesTailwind(files) ? 'tailwind' : 'css';
    const instructions: SystemModelMessage[] = [
      {
        role: 'system',
        content: input.firstBuild
          ? loadFirstBuildPrompt(kind, styling)
          : loadSystemPrompt(
              input.lane,
              kind,
              styling,
              // OS1.4: a single-owner install has no plans or prices to tell the owner about.
              this.config.get('core').SINGLE_OWNER ? installFactsText() : this.pricing.priceList(),
            ),
      },
      {
        role: 'system',
        content: this.stableBlock(project, files, input.clientTimezone),
      },
    ];
    // DYNAMIC-SITES-PLAN DY1.8: the agent learns how the site's backend works (and that it never writes one) once the
    // project has data or asks for it.
    if (isSampleMode(files)) {
      // BUILDER-ENHANCEMENTS K1: an app on sample data (its first build, and every turn until it's made real) gets the
      // screens, the hooks and the seed's format, never the backend reference: code works out its schema.
      instructions.push({ role: 'system', content: appReferenceSampleText() });
    } else if (input.firstBuild) {
      // EN14: a store's first build gets only how its pages read the store (code set it up); an app the full reference;
      // a business website none (its first build has no data tools).
      if (kind === 'store') {
        instructions.push({ role: 'system', content: appReferenceStoreText() });
      } else if (kind !== 'website') {
        instructions.push({ role: 'system', content: this.appReference(input, project) });
      }
    } else if (usesAppData(project, files, textOf(trigger))) {
      // EN15: only a project with data (or asking for it) gets the reference, the same rule as its app tools.
      instructions.push({ role: 'system', content: this.appReference(input, project) });
    }
    // EB9.4: on their Supabase, what this turn may do there.
    if ('get_backend' in input.tools || backendModeOf(files) === 'supabase') {
      instructions.push({ role: 'system', content: supabaseText(input.tools) });
    }
    // AI-KEYS-PLAN AK8.2: how the app's AI works, only where it's on or asked for.
    if ((project.capabilities ?? []).includes('ai') || AI_REQUEST_RE.test(textOf(trigger))) {
      instructions.push({ role: 'system', content: appAiReferenceText() });
    }
    // DY2.3: what the site's app holds right now (collections, counts, who sees what), in the volatile part.
    const appBlock = files.has(APP_SCHEMA_PATH) ? await this.appBlock(project.id, files) : '';
    // DY2.9: on bigger sites, the files most likely to matter for this message.
    const filesBlock =
      input.lane === 'build'
        ? await this.rankedFilesBlock(project.id, files, trigger, sectionRefs)
        : '';
    if (input.summary) {
      instructions.push({
        role: 'system',
        content: `${CHAT_NOTES_HEADING} (older messages were summarized)\n${input.summary.text}`,
      });
    }

    // Q2: the site state, not the chat, is the source of truth, so only the last few turns go in word for word;
    // older ones are in the chat summary (compacted between turns), and the owner's words from the turns in between
    // are listed (AC6).
    const sinceSummary = selectHistory(
      input.history,
      trigger,
      input.summary?.throughCreatedAt ?? null,
    );
    const earlier = earlierRequestsBlock(
      earlierRequests(sinceSummary, LANES[input.lane].historyRuns),
    );
    if (earlier) {
      instructions.push({ role: 'system', content: earlier });
    }
    const includedHistory = lastRuns(sinceSummary, LANES[input.lane].historyRuns);
    const historyMessages = await this.toModelMessages(includedHistory, input.tools);

    const index = input.lane === 'quick' ? textIndex(files) : '';
    const refBlock =
      input.lane === 'build'
        ? `${this.siteFilesBlock(
            files,
            input.scope === 'section' ? sectionRefs : null,
            [...draftPaths, ...(await this.priorityPaths(project.id, files, trigger, sectionRefs))],
            kind === 'website' || kind === 'store' ? SITE_FILES_MAX_TOKENS : APP_FILES_MAX_TOKENS,
          )}${this.sectionRefsBlock(sectionRefs, files, false)}`
        : `${this.namedFilesBlock(files, trigger, sectionRefs)}${index ? `\n\nText on the site (exactly as in each file; a long text ends in … where it's cut short, so copy the rest from the file):\n${index}` : ''}${this.sectionRefsBlock(sectionRefs, files)}`;
    const triggerText = trigger
      ? trigger.parts
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n')
      : '';
    const notes = input.notes.length > 0 ? `\n\n${input.notes.join('\n')}` : '';
    // FA5.1/FA5.2: the message's files after the owner's words, in full or as outlines; FA6.1: earlier ones by name.
    const attachedBlock = attached.length > 0 ? `\n\n${attachedFilesBlock(attached)}` : '';
    const earlierLine = earlierFilesLine(earlierFiles);
    const assetById = new Map(attachments.map((asset) => [asset.id, asset]));
    const attachmentParts = (
      await Promise.all(
        attachmentIds.map(async (id) => {
          const asset = assetById.get(id);
          const part = attachmentToContentPart(asset, id, input.model.supportsVision);
          if (part.type !== 'image') {
            return [{ type: 'text' as const, text: part.text }];
          }
          const bytes = await imageBytes(part.url);
          return [
            bytes
              ? { type: 'image' as const, image: bytes.data, mediaType: bytes.mediaType }
              : { type: 'image' as const, image: part.url },
            { type: 'text' as const, text: describeAttachment(asset!) },
          ];
        }),
      )
    ).flat();
    const userContentWith = (compactOutline: boolean): UserContent => [
      {
        type: 'text',
        text: `${this.volatileBlock(files, page, project, input.clientTimezone, otherChats, compactOutline, codeNotes)}${appBlock}${filesBlock}${refBlock}${
          project.intakeAnswers.intent
            ? '\n' +
              intentBlock(
                project.intakeAnswers.intent,
                runtimeOf(
                  input.tools,
                  input.notes.some((n) => n.includes('Interactive apps enabled')),
                  input.notes.includes(NO_BACKEND_NOTE),
                ),
                Boolean(project.firstBuildCompletedAt),
              )
            : ''
        }${notes}${earlierLine ? `\n\n${earlierLine}` : ''}\n\n${triggerText}${attachedBlock}`.trim(),
      },
      ...attachmentParts,
    ];
    const fixedTokens = estimatePromptTokens([...instructions, ...historyMessages]);
    const fits = (content: UserContent) =>
      !input.budgetTokens || fixedTokens + estimatePromptTokens([content]) <= input.budgetTokens;
    let userContent = userContentWith(false);
    if (!fits(userContent)) {
      userContent = userContentWith(true);
    }
    const messages: ModelMessage[] = [...historyMessages, { role: 'user', content: userContent }];

    return {
      instructions,
      messages,
      estimatedTokens: estimatePromptTokens([...instructions, ...messages]),
      includedHistory,
    };
  }

  /** How the app's data works, or (EB9.4) that it has none. */
  private appReference(input: ContextInput, project: ProjectEntity): string {
    return input.notes.includes(NO_BACKEND_NOTE)
      ? BROWSER_APP_TEXT
      : appReferenceText({ store: hasStore(project) });
  }

  private async toModelMessages(
    messages: AgentUIMessage[],
    tools: ToolSet,
  ): Promise<ModelMessage[]> {
    const cleaned = messages
      .map((message) => ({
        ...message,
        parts: withFileNames(message, withDetailsAsData(message))
          .filter(
            (part) =>
              MODEL_PART_TYPES.has(part.type) ||
              (part.type.startsWith('tool-') &&
                'state' in part &&
                part.state === 'output-available'),
          )
          .map((part): AgentUIMessage['parts'][number] =>
            part.type.startsWith('tool-') && 'output' in part
              ? (Object.assign({}, withoutProviderMetadata(part), {
                  input: earlierToolInput(part.input),
                  output: earlierToolOutput(part.output),
                }) as AgentUIMessage['parts'][number])
              : withoutProviderMetadata(part),
          ),
      }))
      .filter((message) => message.parts.length > 0);
    return convertToModelMessages(cleaned, { tools, ignoreIncompleteToolCalls: true });
  }

  /** BQ2.1: the files most likely to matter for this message, best first (pointed at, named, recently changed, most
   * imported), for filling the build lane's file budget on a big site. */
  private async priorityPaths(
    projectId: string,
    files: ReadonlyMap<string, string>,
    trigger: AgentUIMessage | null,
    sectionRefs: SectionRef[],
  ): Promise<string[]> {
    const versions = await this.code.listVersions(projectId, 3);
    const parsed = AppSchemaSchema.safeParse(safeJson(files.get(APP_SCHEMA_PATH)));
    return rankPaths({
      usage: buildUsageIndex(files),
      pointedAt: sectionRefs.flatMap((ref) => {
        const file = fileForRef(ref, files);
        return file ? [file] : [];
      }),
      message: (trigger?.parts ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n'),
      recent: versions.flatMap((version) => version.files.map((change) => change.path)),
      collections: parsed.success ? Object.keys(parsed.data.collections) : [],
    });
  }

  private async rankedFilesBlock(
    projectId: string,
    files: ReadonlyMap<string, string>,
    trigger: AgentUIMessage | null,
    sectionRefs: SectionRef[],
  ): Promise<string> {
    const usage = buildUsageIndex(files);
    if (Object.keys(usage).filter((path) => !path.endsWith('.css')).length <= RANKED_FILES_SHOWN) {
      return '';
    }
    const versions = await this.code.listVersions(projectId, 3);
    const message = (trigger?.parts ?? [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    const pointedAt = sectionRefs.flatMap((ref) => {
      const file = fileForRef(ref, files);
      return file ? [file] : [];
    });
    const parsed = AppSchemaSchema.safeParse(JSON.parse(files.get(APP_SCHEMA_PATH) ?? 'null'));
    const lines = rankedFiles({
      usage,
      pointedAt,
      message,
      recent: versions.flatMap((version) => version.files.map((change) => change.path)),
      collections: parsed.success ? Object.keys(parsed.data.collections) : [],
    });
    return `\n\n## Files most likely to matter\n${lines.join('\n')}`;
  }

  /** DY2.3: one line per collection with its record count, plus the access report. Never buyer details. */
  private async appBlock(projectId: string, files: ReadonlyMap<string, string>): Promise<string> {
    const parsed = AppSchemaSchema.safeParse(JSON.parse(files.get(APP_SCHEMA_PATH) ?? 'null'));
    if (!parsed.success) {
      return `\n\n## App\n${APP_SCHEMA_PATH} has problems; run check_app.`;
    }
    const counts = await this.appDb.withDataScope(projectId, 'live', async (scope) => {
      const rows = (await scope.manager.query(
        `SELECT collection, count(*)::int AS n FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL GROUP BY collection`,
        [scope.projectId, scope.env],
      )) as { collection: string; n: number }[];
      return new Map(rows.map((row) => [row.collection, row.n]));
    });
    const lines = Object.entries(parsed.data.collections).map(([name, collection]) => {
      const fields = Object.entries(collection.fields)
        .map(([field, spec]) => `${field} (${spec.type}${spec.hidden ? ', hidden' : ''})`)
        .join(', ');
      return `- ${name}: ${counts.get(name) ?? 0} records${collection.pages ? `, a page each at ${collection.pages.path}` : ''}. Fields: ${fields}`;
    });
    // K2: an app on sample data has no access rules yet, on purpose: no report to "fix".
    const report = isSampleMode(files) ? '' : accessReportText(runAccessTests(parsed.data).report);
    // SHARED-DATA-PLAN SD4: a project using another's data says whose, and how changes to its setup travel.
    const dataId = await this.appDb.dataProjectId(projectId);
    const home =
      dataId === projectId
        ? ''
        : `\nThis project uses the data of ${(await this.dataSource.query<{ name: string }[]>(`SELECT name FROM projects WHERE id = $1`, [dataId]))[0]?.name ?? 'another project'}: its records, visitor accounts, files and the four files app/schema.json, app/auth.json, app/actions.json and app/settings.json. A change to those four is saved there too (it must keep that project's pages working). Record pages and the store stay there.`;
    return `\n\n## App (records are managed with the records tools, never in files; details in APP.md)${home}\n${lines.join('\n')}${report ? `\n${report}` : ''}`;
  }

  /**
   * CHAT-ATTACHMENTS-PLAN FA6.1: files from this chat's earlier messages, newest first, by name (their text is read
   * with `read_attachment`). Messages that never happened (cancelled) or belong to a later run (queued) are left out.
   * The list comes from the messages themselves, so a compacted chat keeps it (FA6.2).
   */
  private async earlierFiles(
    input: ContextInput,
  ): Promise<{ messageId: string; files: TextFileMeta[] }[]> {
    const triggerAt = input.trigger ? createdAt(input.trigger) : Number.POSITIVE_INFINITY;
    const eligible = new Set(
      input.history
        .filter(
          (message) =>
            message.role === 'user' &&
            message.id !== input.trigger?.id &&
            (message.metadata?.textFiles ?? []).length > 0 &&
            message.metadata?.status !== 'cancelled' &&
            message.metadata?.status !== 'queued' &&
            createdAt(message) <= triggerAt,
        )
        .map((message) => message.id),
    );
    if (eligible.size === 0) {
      return [];
    }
    const listed = await this.textFiles.listForSession(input.sessionId);
    return listed.filter((entry) => eligible.has(entry.messageId)).toReversed();
  }

  /** Facts about the business, straight from the project record (never a hand-kept copy that can go stale).
   * Intake's vibe is left out on purpose: the site itself is the design, and a stored vibe pulls every
   * redesign back to the same look. */
  private stableBlock(
    project: ProjectEntity,
    files: ReadonlyMap<string, string>,
    clientTimezone: string,
  ): string {
    const intake = project.intakeAnswers;
    const facts = {
      businessType: project.businessType ?? undefined,
      description: intake.description,
      services: intake.services,
      customers: intake.targetCustomers,
      serviceArea: intake.serviceArea,
      goals: intake.goals,
      ownersBrandColors: Array.isArray(intake.brandColors) ? intake.brandColors : undefined,
      brief: intake.brief,
    };
    // The currency for every price and amount, so a Pakistani owner's app isn't in pounds one build and rupees the next.
    const money = moneyLine(files, project, clientTimezone);
    return [
      '## Business',
      JSON.stringify(project.siteSettings),
      JSON.stringify(facts),
      ...(money ? [money] : []),
    ].join('\n');
  }

  /** The draft's content version and the live deployment's, for the "unpublished changes" line. */
  private async publishState(
    project: ProjectEntity,
  ): Promise<{ contentVersion: number; liveContentVersion: number | null }> {
    const live = project.activeDeploymentId
      ? await this.dataSource
          .getRepository(DeploymentEntity)
          .findOne({ where: { id: project.activeDeploymentId } })
      : null;
    return {
      contentVersion: project.contentVersion,
      liveContentVersion: live?.contentVersion ?? null,
    };
  }

  private volatileBlock(
    files: ReadonlyMap<string, string>,
    page: { contentVersion: number; liveContentVersion: number | null },
    project: ProjectEntity,
    clientTimezone: string,
    otherChats: string[],
    compactOutline = false,
    codeNotes: string[] = [],
  ): string {
    const outline = siteOutline(files, { compact: compactOutline });
    const unpublished =
      page.liveContentVersion === null || page.liveContentVersion < page.contentVersion;
    const publishLine =
      page.liveContentVersion === null
        ? 'Not published yet.'
        : unpublished
          ? `Published, but there are unpublished changes (draft v${page.contentVersion}, live v${page.liveContentVersion}).`
          : `Published and up to date (v${page.contentVersion}).`;
    const domainLine = project.customDomain
      ? `Custom domain: ${project.customDomain}.`
      : 'No custom domain connected yet.';
    const placeholderWarnings = this.placeholderWarnings(files);
    const today = this.todayInTimezone(clientTimezone);

    return [
      `<site_state date="${today}" timezone="${clientTimezone}">`,
      'The site (pages, the sections on them and their files):',
      ...outline,
      '',
      publishLine,
      domainLine,
      ...(placeholderWarnings.length > 0 ? [`Note: ${placeholderWarnings.join(' ')}`] : []),
      `Current look: ${themeSummary(files)}`,
      ...(otherChats.length > 0 ? ['', 'Other chats (changes made there):', ...otherChats] : []),
      ...(codeNotes.length > 0 ? ['', ...codeNotes] : []),
      '</site_state>',
    ].join('\n');
  }

  /** A6.2: the last few changes made from *other* chats in the past day, so this chat isn't surprised.
   * A chat is private to the person in it (TEAMS-PLAN TM0.6) and its title comes from their words, so another
   * person's changes show without it. */
  private async otherChatsActivity(projectId: string, sessionId: string): Promise<string[]> {
    const rows = (await this.dataSource.query(
      `SELECT cs."summary", cs."createdAt", s."title",
              COALESCE(s."actorUserId", s."userId") = COALESCE(me."actorUserId", me."userId") AS "own"
         FROM "code_versions" cs
         JOIN "agent_runs" r ON r."id" = cs."runId"
         JOIN "agent_sessions" s ON s."id" = r."sessionId"
         JOIN "agent_sessions" me ON me."id" = $2
        WHERE cs."projectId" = $1 AND r."sessionId" <> $2 AND cs."createdAt" > $3
        ORDER BY cs."createdAt" DESC
        LIMIT 5`,
      [projectId, sessionId, new Date(Date.now() - DAY_MS)],
    )) as { summary: string; createdAt: Date; title: string; own: boolean }[];
    return rows.map(
      (row) =>
        `- In ${row.own ? `the "${row.title}" chat` : "someone else's chat"}: ${row.summary} (${this.ago(new Date(row.createdAt))})`,
    );
  }

  private ago(date: Date): string {
    const minutes = Math.max(1, Math.round((Date.now() - date.getTime()) / 60_000));
    return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
  }

  /** Q2.4: every file of the site for design work, while it fits, with the built-in CSS behind its classes. */
  /** Every site file in full, or for a section/page job (`scoped`: the refs pointed at) the pages, layout and
   * styles in full, the pointed-at sections plus one other as a style example, and the rest by path only. */
  private siteFilesBlock(
    files: ReadonlyMap<string, string>,
    scoped: SectionRef[] | null = null,
    priority: readonly string[] = [],
    maxTokens = SITE_FILES_MAX_TOKENS,
  ): string {
    // BQ3.3: the starter's UI components, still as shipped, are named with their API instead of shown: the model
    // knows shadcn/ui. A component the model restyled is shown like any file.
    const stockUi = [...files].filter(([path, content]) => UI_COMPONENT_FILES[path] === content);
    // EN20: an app look's screen pieces, still as shipped, are named with their props, not shown (about 30k characters).
    const stockScreens = [...files].filter(([path, content]) => APP_SCREEN_FILES[path] === content);
    let inputs = [...buildInputs(files)].filter(
      ([path, content]) =>
        path !== 'theme.json' &&
        // K2: the data mode is the platform's; the sample-data section says what it means.
        path !== APP_DATA_PATH &&
        UI_COMPONENT_FILES[path] !== content &&
        APP_SCREEN_FILES[path] !== content,
    );
    let listed: string[] = [];
    // Hiding files only pays on big sites: on a small one the model reads them back one call at a time, and extra
    // calls cost more than the tokens saved (ai:eval 2026-09-26: 6-7 reads on a ~5k-token site).
    const scopeWorthIt =
      scoped !== null &&
      estimatePromptTokens(inputs.map(([, content]) => content)) > SCOPED_FILES_MIN_TOKENS;
    if (scoped && scopeWorthIt) {
      const pointed = new Set(
        scoped.map((ref) => fileForRef(ref, files)).filter((path): path is string => Boolean(path)),
      );
      const sections = inputs.filter(([path]) => path.startsWith('src/sections/'));
      const example = sections.find(([path]) => !pointed.has(path))?.[0];
      const keep = (path: string) =>
        !path.startsWith('src/sections/') || pointed.has(path) || path === example;
      listed = inputs.filter(([path]) => !keep(path)).map(([path]) => path);
      inputs = inputs.filter(([path]) => keep(path));
    }
    const tokens = estimatePromptTokens(inputs.map(([, content]) => content));
    let partial = false;
    if (tokens > maxTokens) {
      // BQ2.1: too big to show whole. The files every change needs and the ones most likely to matter for this
      // message go in full while they fit; the rest by name. Showing none (as before) sent every later turn on a
      // grown app to read files one call at a time.
      const byPath = new Map(inputs);
      const order = [
        ...new Set([...CORE_FILES, ...priority, ...inputs.map(([path]) => path)]),
      ].filter((path) => byPath.has(path));
      let used = 0;
      const shown: [string, string][] = [];
      for (const path of order) {
        const cost = estimatePromptTokens([byPath.get(path)!]);
        if (used + cost <= maxTokens) {
          shown.push([path, byPath.get(path)!]);
          used += cost;
        }
      }
      const shownPaths = new Set(shown.map(([path]) => path));
      listed = [...listed, ...inputs.map(([path]) => path).filter((path) => !shownPaths.has(path))];
      inputs = shown;
      partial = true;
    }
    const kit = kitStylesFor(
      inputs.map(([, content]) => content).join('\n'),
      undefined,
      usesTailwind(files),
    );
    const others = `${
      listed.length > 0
        ? partial
          ? `\n\nOther files (not shown; \`read_file\` what you need): ${listed.join(', ')}`
          : `\n\nOther section files (not shown; \`read_file\` one only if you must): ${listed.join(', ')}`
        : ''
    }${stockUi.length > 0 ? `\n\n${uiComponentsNote()}` : ''}${
      stockScreens.length > 0
        ? `\n\nScreen pieces in src/components/app (not shown; import them, \`read_file\` one only to change it):\n${stockScreens
            .map(([path, content]) => `--- ${path}\n${componentApi(content)}`)
            .join('\n')}`
        : ''
    }`;
    const heading = partial
      ? 'The site is too big to show whole. The files most likely to matter for this message, in full'
      : listed.length > 0
        ? 'The site files this job needs'
        : 'Every file of the site as it is now';
    return `\n\n${heading}:\n${inputs
      .map(([path, content]) => `\n--- ${path}\n${content.trimEnd()}`)
      .join(
        '\n',
      )}${others}${kit ? `\n\nBuilt-in styles behind the classes these files use:\n\`\`\`css\n${kit}\n\`\`\`` : ''}`;
  }

  /** AGENT-CONTEXT-PLAN AC2.1: in the chat lane, the files the owner's message names, in full while they fit
   * `CHAT_FILES_MAX_TOKENS`, so a change to them needs no read first. Files pointed at are shown with the pointer. */
  private namedFilesBlock(
    files: ReadonlyMap<string, string>,
    trigger: AgentUIMessage | null,
    sectionRefs: SectionRef[],
  ): string {
    const message = (trigger?.parts ?? [])
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n');
    const pointed = new Set(sectionRefs.map((ref) => fileForRef(ref, files)));
    const named = filesNamedIn(message, files).filter((path) => !pointed.has(path));
    if (named.length === 0) {
      return '';
    }
    let used = 0;
    const shown: string[] = [];
    const listed: string[] = [];
    for (const path of named) {
      const content = files.get(path)!;
      const cost = estimatePromptTokens([content]);
      if (used + cost <= CHAT_FILES_MAX_TOKENS) {
        shown.push(`\n--- ${path}\n${content.trimEnd()}`);
        used += cost;
      } else {
        listed.push(path);
      }
    }
    return `${
      shown.length > 0
        ? `\n\nFiles your message names, as they are now (edit them straight away, no read_file needed):\n${shown.join('\n')}`
        : ''
    }${listed.length > 0 ? `\n\nAlso named (not shown; read_file what you need): ${listed.join(', ')}` : ''}`;
  }

  /** The sections the owner pointed at in the preview, with their file's code (so the edit needs no read).
   * Without `withCode` (the build lane already shows every file) it only says where they are. */
  private sectionRefsBlock(
    refs: SectionRef[],
    files: ReadonlyMap<string, string>,
    withCode = true,
  ): string {
    if (refs.length === 0) {
      return '';
    }
    const lines = refs.map((ref) => {
      const stamp = ref.source ? parseSourceRef(ref.source) : null;
      const path = fileForRef(ref, files);
      const content = path ? files.get(path)! : null;
      if (!path || content === null) {
        return ref.sectionId === BUILT_IN_REGION_ID
          ? `- ${ref.label} (drawn by the platform, not by the project's files)`
          : `- ${ref.label} [${ref.sectionId}] (no longer exists)`;
      }
      // E4: one element, not the whole section: say exactly where its JSX starts.
      const exact =
        stamp && stamp.path === path
          ? ` The exact element is the JSX starting at line ${stamp.line}, column ${stamp.column}.`
          : '';
      if (!withCode) {
        return `- ${ref.label} [${ref.sectionId}] in ${path}.${exact}`;
      }
      const shown =
        content.length <= REF_FILE_MAX_CHARS
          ? content
          : stamp && stamp.path === path
            ? excerptAround(content, stamp.line, REF_FILE_MAX_CHARS)
            : `${content.slice(0, REF_FILE_MAX_CHARS)}\n… (truncated; use read_file)`;
      const kitStyles = kitStylesFor(content, undefined, usesTailwind(files));
      const kit = kitStyles
        ? `\nBuilt-in styles behind its classes:\n\`\`\`css\n${kitStyles}\n\`\`\``
        : '';
      return `- ${ref.label} [${ref.sectionId}] in ${path}.${exact}\n\`\`\`tsx\n${shown}\n\`\`\`${kit}`;
    });
    return `\n\nOwner is pointing at:\n${lines.join('\n')}`;
  }

  private todayInTimezone(timezone: string): string {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  private placeholderWarnings(files: ReadonlyMap<string, string>): string[] {
    const serialized = [...files.values()];
    return GENERIC_FALLBACK_MARKERS.filter((marker) =>
      serialized.some((text) => text.includes(marker)),
    ).map(
      (marker) => `some content still reads "${marker}": a real detail was never given for it.`,
    );
  }
}

/**
 * CHAT-ATTACHMENTS-PLAN FA6.1: an earlier message's files are not sent again, only named, so the model can match them
 * to the "attached earlier" list and read them with `read_attachment`. A message of files alone (empty text) has no
 * empty text part, which some providers refuse.
 */
export function withFileNames(
  message: AgentUIMessage,
  parts: AgentUIMessage['parts'],
): AgentUIMessage['parts'] {
  const files = message.role === 'user' ? (message.metadata?.textFiles ?? []) : [];
  if (files.length === 0) {
    return parts;
  }
  return [
    ...parts.filter((part) => part.type !== 'text' || part.text.trim() !== ''),
    {
      type: 'text',
      text: `(Attached: ${files.map((file) => `${file.name} as ${file.id}`).join(', ')})`,
    },
  ];
}

/** APP-INTENT-PLAN AD10: a saved details form reaches the model as data, not as the bubble's prose to re-read. */
function withDetailsAsData(message: AgentUIMessage): AgentUIMessage['parts'] {
  const details = message.role === 'user' ? message.metadata?.details : undefined;
  if (!details) {
    return message.parts;
  }
  const values = Object.fromEntries(details.values.map(({ key, value }) => [key, value]));
  const saved =
    details.saved.length > 0
      ? ` Already saved for you (business details and store settings): ${details.saved.join(', ')}. Don't save these again: only put them on the site.`
      : '';
  return [
    {
      type: 'text',
      text: `(I filled in your form "${details.title}". My answers, as data: ${JSON.stringify(values)}.${saved} Put them on the site where they belong, replacing any placeholders for them, and keep their exact values.)`,
    },
    ...message.parts.filter((part) => part.type !== 'text'),
  ];
}
