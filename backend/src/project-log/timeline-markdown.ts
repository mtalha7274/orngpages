import {
  cardActions,
  cardPicture,
  cardSpan,
  cardVersions,
  cardWords,
  groupEntries,
  type LogCard,
  type LogEntryDto,
  logRefLabel,
  type OwnerMessageData,
  stepsOf,
  workSummary,
} from '@repo/shared/mcp';
import type { LogLine } from './log-format';

/** A stored line as the timeline reads it (the dashboard's shape). */
export function lineToDto(line: LogLine): LogEntryDto {
  return {
    id: line.id,
    author: line.author,
    kind: line.kind,
    clientName: line.clientName,
    text: line.text,
    data: line.data,
    readAt: line.readAt?.toISOString() ?? null,
    readBy: line.readByClientName,
    createdAt: line.createdAt.toISOString(),
  };
}

/** "> " before every line: someone's own words, kept as they wrote them. */
function quoted(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

/** "14:05" in UTC. */
function clock(iso: string): string {
  return iso.slice(11, 16);
}

function cardBlock(
  entries: readonly LogEntryDto[],
  reply: LogEntryDto | undefined,
  undone: ReadonlySet<string>,
): string {
  const app = entries[0]!.clientName ?? 'Your AI';
  const span = cardSpan(entries);
  const versions = cardVersions(entries);
  const undoneCount = versions.filter((id) => undone.has(id)).length;
  const state =
    undoneCount === 0
      ? null
      : undoneCount === versions.length
        ? 'undone'
        : `${undoneCount} of ${versions.length} changes undone`;
  const head = [
    `### ${clock(entries[0]!.createdAt)} · ${app}`,
    span ? `worked ${span}` : null,
    state,
  ]
    .filter(Boolean)
    .join(' · ');
  const words = cardWords(entries);
  const actions = cardActions(entries);
  const picture = cardPicture(entries);
  const lines = [head, ''];
  // Saves from before the words were stored already say "Changed 2 files".
  if (words.length > 0)
    lines.push(
      words[0]!.startsWith('Changed ') ? words.join(' · ') : `Changed: ${words.join(' · ')}`,
    );
  if (actions.length > 0) lines.push(`${words.length > 0 ? 'Also: ' : ''}${actions.join(' · ')}`);
  if (words.length === 0 && actions.length === 0) lines.push('Looked over the site (no changes).');
  if (picture) lines.push('', `Picture of ${picture.path}: ${picture.url}`);
  // You, 2026-12-07: everything the card's Details show, in order: each step with its files, and its notes.
  lines.push('', `Details: ${workSummary(entries)}`, ...detailLines(entries, undone));
  if (reply) lines.push('', `${app} said:`, '', quoted(reply.text));
  return lines.join('\n');
}

/** The card's Details as the panel lists them: each step (its files in full, undone or not) and note, in order. */
function detailLines(entries: readonly LogEntryDto[], undone: ReadonlySet<string>): string[] {
  return entries.flatMap((entry) =>
    entry.kind === 'PROGRESS'
      ? [`- ${clock(entry.createdAt)} Note: ${entry.text.trim().replaceAll('\n', ' ')}`]
      : stepsOf(entry).map((step) => {
          const files =
            step.paths && step.paths.length > 0
              ? `: ${step.paths.map((path) => `\`${path}\``).join(', ')}`
              : '';
          const state = step.versionId && undone.has(step.versionId) ? ' (undone)' : '';
          return `- ${clock(step.at)} ${step.label}${files}${state}`;
        }),
  );
}

/** YA1.8: what an owner message pointed at and how many files went with it, and whether it was taken back. */
function ownerExtras(entry: LogEntryDto): string {
  const data = entry.data as OwnerMessageData;
  const parts = [
    ...(data.withdrawnAt ? ['withdrawn'] : []),
    ...(data.refs?.length ? [`about ${data.refs.map(logRefLabel).join(', ')}`] : []),
    ...(data.attachmentIds?.length
      ? [`${data.attachmentIds.length} ${data.attachmentIds.length === 1 ? 'file' : 'files'}`]
      : []),
  ];
  return parts.length > 0 ? ` (${parts.join(' · ')})` : '';
}

const CARD_STATES = {
  waiting: 'waiting',
  saved: 'answered',
  skipped: 'skipped',
  approved: 'you said yes',
  declined: 'you said no',
  expired: 'not answered in time',
} as const;

function entryBlock(entry: LogEntryDto): string {
  const at = clock(entry.createdAt);
  const app = entry.clientName ?? 'Your AI';
  switch (entry.kind) {
    case 'REQUEST':
      // The owner's words, which their AI posted from its own chat.
      return `### ${at} · You, in ${app}\n\n${quoted(entry.text)}`;
    case 'NOTE':
      return `### ${at} · Handoff note from ${app}\n\n${entry.text.trim()}`;
    case 'CARD': {
      const card = entry.data as unknown as LogCard;
      const asked = card.card === 'secret' ? `the key ${card.name}` : card.title;
      const state = CARD_STATES[card.answer ?? 'waiting'];
      return `### ${at} · ${app} asked you: ${asked} (${state})`;
    }
    case 'ANSWER':
      return `### ${at} · Your answer\n\n${quoted(entry.text)}`;
    case 'MESSAGE':
      return entry.author === 'OWNER'
        ? `### ${at} · You${ownerExtras(entry)}\n\n${quoted(entry.text)}`
        : `### ${at} · ${entry.author === 'SYSTEM' ? (entry.clientName ?? 'Note') : app}\n\n${entry.text.trim()}`;
    default:
      return `### ${at} · ${app}\n\n${entry.text.trim()}`;
  }
}

/**
 * MCP-FIRST-PLAN MF11.9: the owner's "Download log" (and the log in Download your data): the same cards the Changes
 * panel shows, oldest first, by day: what each AI changed in plain words, its picture, its details (every step with
 * its files and notes, what was undone), its reply, and what the owner asked. Times are UTC. Never a key's value: the log never holds one.
 */
export function timelineMarkdown(
  projectName: string,
  lines: readonly LogLine[],
  undone: ReadonlySet<string>,
  now = new Date(),
): string {
  const out = [
    `# ${projectName}: changes`,
    '',
    `What your AI did on this site and what you asked it, oldest first. Downloaded ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC; times are UTC.`,
  ];
  let day = '';
  for (const item of groupEntries(lines.map(lineToDto))) {
    const first = item.type === 'work' ? item.entries[0]! : item.entry;
    const date = first.createdAt.slice(0, 10);
    if (date !== day) {
      day = date;
      out.push('', `## ${date}`);
    }
    out.push(
      '',
      item.type === 'work' ? cardBlock(item.entries, item.reply, undone) : entryBlock(item.entry),
    );
  }
  if (lines.length === 0) out.push('', 'Nothing yet.');
  return `${out.join('\n')}\n`;
}
