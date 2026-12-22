import { CAPABILITIES, type CapabilityId, CapabilityIdSchema } from '@repo/shared/app';
import {
  type ActivityData,
  type ActivityStep,
  activityText,
  FILE_TOOLS,
  type LogAuthor,
  type LogKind,
  LOG_MERGE_MS,
} from '@repo/shared/mcp';

/** MF4 5.5: each tool's step in plain words, past tense. A tool not listed here shows its title. */
const STEP_LABELS: Record<string, string> = {
  undo: 'Undid a change',
  publish_project: 'Published',
  run_check: 'Checked',
  take_screenshot: 'Took a screenshot',
  create_project: 'Created the project',
  // Removed 2026-12-07; kept so older log entries still read in words.
  ask_builder: 'Asked the builder',
  test_app: 'Tested the app',
  change_records: 'Changed records',
  enable_capability: 'Turned on a feature',
  update_business_details: 'Changed the business details',
  update_project: 'Changed the name or tagline',
  connect_domain: 'Started connecting a domain',
  change_database: 'Changed the database',
  deploy_function: 'Deployed a function',
  set_up_sign_in: 'Set up how visitors sign in',
  add_owner_steps: 'Added steps to your list',
};

/** EXTERNAL-BACKEND-PLAN EB4.3: a change to the backend that waits for the owner hasn't happened yet. */
const BACKEND_CHANGES = new Set(['change_database', 'deploy_function', 'set_up_sign_in']);
const NOT_DONE: Record<string, string> = {
  waiting: 'Asked for your yes',
  running: 'Sent a change to Supabase',
  declined: 'Left it as you said',
};
const notDone = (tool: string, result: Record<string, unknown>) =>
  BACKEND_CHANGES.has(tool) && typeof result.status === 'string'
    ? (NOT_DONE[result.status] ?? null)
    : null;

/** Tools that change nothing but are worth showing the owner (a check, a screenshot, a test). */
export const LOGGED_READS = new Set(['run_check', 'take_screenshot', 'test_app']);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** "Turned on Users and Database": the features a call turned on, by their names in the dashboard. */
function turnedOn(result: Record<string, unknown>): string | null {
  const added = Array.isArray(result.added)
    ? result.added.filter((id): id is CapabilityId => CapabilityIdSchema.safeParse(id).success)
    : [];
  if (added.length === 0) return null;
  const names = added.map((id) => CAPABILITIES[id].label);
  return `Turned on ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}`;
}

export { activityText };

/** One step from a successful call and what it returned. */
export function activityStep(tool: string, title: string, output: unknown, at: Date): ActivityStep {
  const result = asRecord(output);
  const paths = Array.isArray(result.paths)
    ? result.paths.filter((path): path is string => typeof path === 'string')
    : undefined;
  const versionId = typeof result.versionId === 'string' ? result.versionId : undefined;
  const label = FILE_TOOLS.has(tool)
    ? `Changed ${paths?.length ?? 1} ${paths?.length === 1 ? 'file' : 'files'}`
    : ((tool === 'enable_capability' ? turnedOn(result) : notDone(tool, result)) ??
      (tool === 'deploy_function' && result.removed === true ? 'Removed a function' : null) ??
      STEP_LABELS[tool] ??
      title);
  return {
    tool,
    label,
    at: at.toISOString(),
    ...(paths && paths.length > 0 ? { paths } : {}),
    ...(versionId ? { versionId } : {}),
  };
}

/** MF4.9: what an app is doing now, from the tool it just called, in the owner's words. */
const DOING: readonly [readonly string[], string][] = [
  [['write_file', 'edit_file', 'apply_changes', 'delete_file', 'undo'], 'Changing the site'],
  [['run_check'], 'Checking the site'],
  [['take_screenshot'], 'Looking at the pages'],
  [['test_app'], 'Testing the app'],
  [['publish_project'], 'Publishing'],
  [['create_project'], 'Creating the project'],
  [['get_handoff'], 'Catching up on the project'],
  [['write_handoff_note'], 'Writing a handoff note'],
  [['search_photos', 'list_images'], 'Picking photos'],
  [['list_records', 'change_records'], 'Working on records'],
  [['enable_capability'], 'Turning on features'],
  [
    [...BACKEND_CHANGES, 'get_backend', 'query_database', 'get_backend_logs', 'add_owner_steps'],
    'Working on the backend',
  ],
  [['ask_owner', 'request_secret'], 'Asking you something'],
];

export function workingLabel(tool: string): string {
  return DOING.find(([tools]) => tools.includes(tool))?.[1] ?? 'Reading the site';
}

/** Whether a new step from this connection joins the latest entry, or starts its own. */
export function canMerge(
  latest: { kind: LogKind; grantId: string | null; data: Record<string, unknown> } | null,
  grantId: string,
  at: Date,
): boolean {
  if (!latest || latest.kind !== 'ACTIVITY' || latest.grantId !== grantId) return false;
  const lastAt =
    typeof latest.data.lastAt === 'string' ? Date.parse(latest.data.lastAt) : Number.NaN;
  return Number.isFinite(lastAt) && at.getTime() - lastAt <= LOG_MERGE_MS;
}

/** The data of an activity entry after one more step (and any files read since). */
export function withStep(
  previous: ActivityData | null,
  step: ActivityStep,
  reads: number,
): ActivityData {
  return {
    // MF11.7: kept until the next render replaces it (and deletes the old file).
    ...(previous?.picture ? { picture: previous.picture } : {}),
    steps: [...(previous?.steps ?? []), step],
    reads: (previous?.reads ?? 0) + reads,
    lastAt: step.at,
  };
}

/** The minimum an entry needs to be shown to an AI or exported. */
export interface LogLine {
  id: string;
  author: LogAuthor;
  kind: LogKind;
  clientName: string | null;
  text: string;
  data: Record<string, unknown>;
  readAt: Date | null;
  readByClientName: string | null;
  createdAt: Date;
}

function who(entry: LogLine): string {
  if (entry.author === 'OWNER') return 'Owner';
  // The owner's words, which their app posted from its own chat: the owner's, not the app's.
  if (entry.kind === 'REQUEST') return `Owner (in ${entry.clientName ?? 'their app'})`;
  if (entry.author === 'SYSTEM') return entry.clientName ?? 'System';
  return entry.clientName ?? 'An app';
}

const KIND_WORDS: Record<LogKind, string> = {
  MESSAGE: 'message',
  REQUEST: 'request',
  PROGRESS: 'progress',
  ACTIVITY: 'activity',
  NOTE: 'handoff note',
  CARD: 'question for the owner',
  ANSWER: 'answer',
};

/** One entry as a line (or block) of Markdown. Activity is always one line (MF4 5.6). */
export function entryMarkdown(entry: LogLine): string {
  const at = entry.createdAt.toISOString().slice(0, 16).replace('T', ' ');
  const head = `**${who(entry)}** · ${KIND_WORDS[entry.kind]} · ${at} UTC`;
  if (entry.kind === 'ACTIVITY') return `- ${at} UTC · ${who(entry)}: ${entry.text}`;
  return `${head}\n\n${entry.text}`;
}

/** The whole log as Markdown, oldest first: the owner's download, the data export and `export_log`. */
export function logMarkdown(projectName: string, entries: readonly LogLine[]): string {
  const blocks = entries.map(entryMarkdown);
  return [`# ${projectName}: log`, '', ...blocks.flatMap((block) => [block, ''])].join('\n');
}

export interface HandoffBody {
  /** Entries after the latest note, newest within the budget, oldest first. */
  entries: string[];
  /** Entries after the note that didn't fit and were left out (counted, not sent). */
  omitted: number;
}

/**
 * MF4 5.3 and 5.6: the entries after the latest note, newest first until `budget` characters, then put back in time
 * order. Activity is one line each. Unread owner messages are sent apart, word for word, so they are never cut.
 */
export function handoffBody(entries: readonly LogLine[], budget: number): HandoffBody {
  const kept: string[] = [];
  let used = 0;
  let omitted = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const text = entryMarkdown(entries[index]!);
    if (used + text.length > budget) {
      omitted = index + 1;
      break;
    }
    kept.push(text);
    used += text.length;
  }
  return { entries: kept.toReversed(), omitted };
}
