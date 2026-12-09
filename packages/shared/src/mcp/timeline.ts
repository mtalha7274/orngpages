import { changeSentence, changeWords, sentence } from './change-words';
import {
  type ActivityStep,
  activityText,
  FILE_TOOLS,
  type LogEntryDto,
  type LogPicture,
  LOG_WORKING_MS,
} from './log';

/**
 * MCP-FIRST-PLAN MF11.9: the changes timeline, shared by the dashboard's cards and the owner's download (so both say the
 * same thing). One item is an entry shown as itself, or a card: a run of one app's work (its activity and progress
 * notes), with the reply it posted right after it.
 */
export type LogItem =
  | { type: 'entry'; entry: LogEntryDto }
  | { type: 'work'; id: string; entries: LogEntryDto[]; reply?: LogEntryDto };

export type LogCardItem = Extract<LogItem, { type: 'work' }>;

/** Steps a card's words leave out: a check or a screenshot is how the app works, not what it changed. */
const QUIET_STEPS = new Set(['run_check', 'take_screenshot']);

export function stepsOf(entry: LogEntryDto): ActivityStep[] {
  return entry.kind === 'ACTIVITY' ? ((entry.data.steps as ActivityStep[] | undefined) ?? []) : [];
}

/**
 * A card's detail lines, oldest first: its progress notes, and its steps with a run of the same step (the same call
 * again, nothing saved to undo) folded into one line with a count: "Took a screenshot ×2".
 */
export type CardLine =
  | { type: 'progress'; key: string; entry: LogEntryDto }
  | { type: 'step'; key: string; step: ActivityStep; count: number };

export function cardLines(entries: readonly LogEntryDto[]): CardLine[] {
  const lines: CardLine[] = [];
  for (const entry of entries) {
    if (entry.kind === 'PROGRESS') {
      lines.push({ type: 'progress', key: entry.id, entry });
      continue;
    }
    for (const step of stepsOf(entry)) {
      const last = lines.at(-1);
      if (
        last?.type === 'step' &&
        !step.versionId &&
        !last.step.versionId &&
        !step.paths?.length &&
        !last.step.paths?.length &&
        last.step.tool === step.tool &&
        last.step.label === step.label
      ) {
        last.count += 1;
      } else {
        lines.push({ type: 'step', key: `${entry.id}-${step.at}-${step.tool}`, step, count: 1 });
      }
    }
  }
  return lines;
}

/**
 * 2026-12-08 (you: "more human readable"): steps in the owner's words, read by tool so older entries say it too. A
 * tool not listed keeps the label it was saved with ("Turned on Users", "Changed records").
 */
const STEP_WORDS: Record<string, string> = {
  run_check: 'Checked the site for errors',
  take_screenshot: 'Took a picture of the page',
  publish_project: 'Published the site',
  undo: 'Undid a change',
};

/** One step in words: "Changed the home page and the colours and fonts", "Checked the site for errors". */
export function stepWords(step: ActivityStep): string {
  if (FILE_TOOLS.has(step.tool)) {
    return changeSentence([step.changes]).replace(/\.$/, '') || step.label;
  }
  return STEP_WORDS[step.tool] ?? step.label;
}

/** A step line: its words, with a repeat counted: "Took a picture of the page (twice)". */
export function stepLineText(line: Extract<CardLine, { type: 'step' }>): string {
  const times = line.count === 2 ? ' (twice)' : line.count > 2 ? ` (${line.count} times)` : '';
  return `${stepWords(line.step)}${times}`;
}

/** The files a step saved, by name, for a tooltip: "Home.tsx, styles.css". */
export function stepFiles(step: ActivityStep): string {
  return (step.paths ?? []).map((path) => path.split('/').pop()).join(', ');
}

/** "7m", "1h 5m"; nothing under a minute. */
export function spanText(ms: number): string | null {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return null;
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** When an entry last changed: an activity entry gathers steps for a while after it's written. */
function endOf(entry: LogEntryDto): number {
  const lastAt = typeof entry.data.lastAt === 'string' ? Date.parse(entry.data.lastAt) : Number.NaN;
  return Number.isFinite(lastAt) ? lastAt : Date.parse(entry.createdAt);
}

/** The cards after the last entry shown as itself, the newest first. */
function trailingWork(items: readonly LogItem[]): LogCardItem[] {
  const work: LogCardItem[] = [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.type !== 'work') break;
    work.push(item);
  }
  return work;
}

/**
 * MF4.11, MF4.14, MF11.9: consecutive activity and progress entries of one app become one card (another app's steps
 * in between don't split it; a pause of over 5 minutes, a request or its reply ends it). The app's reply goes on its
 * card. Everything else shows as itself.
 */
export function groupEntries(entries: readonly LogEntryDto[]): LogItem[] {
  const items: LogItem[] = [];
  const open = (clientName: string | null) =>
    trailingWork(items).find((item) => item.entries[0]!.clientName === clientName && !item.reply);
  for (const entry of entries) {
    if (entry.kind === 'ACTIVITY' || entry.kind === 'PROGRESS') {
      const own = open(entry.clientName);
      if (own && Date.parse(entry.createdAt) - endOf(own.entries.at(-1)!) <= LOG_WORKING_MS) {
        own.entries.push(entry);
      } else {
        items.push({ type: 'work', id: entry.id, entries: [entry] });
      }
    } else if (entry.author === 'APP' && entry.kind === 'MESSAGE') {
      const own = open(entry.clientName);
      if (own) own.reply = entry;
      else items.push({ type: 'entry', entry });
    } else {
      items.push({ type: 'entry', entry });
    }
  }
  return items;
}

/** What a card says changed: pages and parts in plain words, or "Changed 2 files" for saves from before the words. */
export function cardWords(entries: readonly LogEntryDto[]): string[] {
  const fileSteps = entries.flatMap(stepsOf).filter((step) => FILE_TOOLS.has(step.tool));
  const words = changeWords(fileSteps.map((step) => step.changes));
  if (words.length > 0 || fileSteps.length === 0) return words;
  return [activityText({ steps: fileSteps })];
}

/** Everything else the app did, once each: "Turned on Users", "Changed records", "Published the site". */
export function cardActions(entries: readonly LogEntryDto[]): string[] {
  const labels = entries
    .flatMap(stepsOf)
    .filter((step) => !FILE_TOOLS.has(step.tool) && !QUIET_STEPS.has(step.tool))
    .map(stepWords);
  return [...new Set(labels)];
}

/**
 * 2026-12-08 (you: "more human readable"): what a card did, in sentences: "Created the project and turned on Database
 * and Users. Changed the home page, the colours and fonts and the data setup." Saves from before the change facts
 * say "Changed 3 files."
 */
export function cardSentence(entries: readonly LogEntryDto[]): string {
  const fileSteps = entries.flatMap(stepsOf).filter((step) => FILE_TOOLS.has(step.tool));
  const changes =
    changeSentence(fileSteps.map((step) => step.changes)) ||
    (fileSteps.length > 0 ? `${activityText({ steps: fileSteps })}.` : '');
  return [sentence(cardActions(entries)), changes].filter(Boolean).join(' ');
}

/** The files a card's saves changed, each once, in order. */
export function cardFiles(entries: readonly LogEntryDto[]): string[] {
  return [
    ...new Set(
      entries
        .flatMap(stepsOf)
        .filter((step) => FILE_TOOLS.has(step.tool))
        .flatMap((step) => step.paths ?? []),
    ),
  ];
}

/** The card's saved changes (for Undo), oldest first, each once. */
export function cardVersions(entries: readonly LogEntryDto[]): string[] {
  return [
    ...new Set(
      entries
        .flatMap(stepsOf)
        .filter((step) => FILE_TOOLS.has(step.tool) && step.versionId)
        .map((step) => step.versionId!),
    ),
  ];
}

/** The card's picture: the newest one on its entries (MF11.7). */
export function cardPicture(entries: readonly LogEntryDto[]): LogPicture | null {
  for (const entry of entries.toReversed()) {
    const picture = entry.data.picture as LogPicture | undefined;
    if (picture) return picture;
  }
  return null;
}

/** When the card's work ended: its newest step, else its newest entry. */
export function cardEnd(entries: readonly LogEntryDto[]): number {
  const lastStep = entries.flatMap(stepsOf).at(-1)?.at;
  return Date.parse(lastStep ?? entries.at(-1)!.createdAt);
}

/** How long the card's work took ("7m"), or nothing under a minute. */
export function cardSpan(entries: readonly LogEntryDto[]): string | null {
  return spanText(cardEnd(entries) - Date.parse(entries[0]!.createdAt));
}

/** "Worked 7m · Changed 20 files · Checked": the details' first line. */
export function workSummary(entries: readonly LogEntryDto[]): string {
  const span = cardSpan(entries);
  const done = activityText({ steps: entries.flatMap(stepsOf) });
  return [span ? `Worked ${span}` : null, done || null].filter(Boolean).join(' · ') || 'Working';
}
