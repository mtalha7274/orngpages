import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { ProjectRight } from '@repo/shared';
import type { AgentTool, ToolContext, ToolFailure, ToolResult } from './agent-tool.interface';
import { parseLooseJson } from './loose-json';

const logger = new Logger('ToolExecutor');

/** How much of a tool's result the model sees by default (B9.2.5). AGENT-QUALITY-PLAN AQ1.1: was 4,000, which cut
 * 13% of file reads, most layout examples and the file shown with a failed edit, so the model edited code it
 * couldn't see. Tools whose result is the content (`read_file`, `layout_examples`) set more. */
const MAX_RESULT_CHARS = 12_000;
/** AQ1.2: multi-line text longer than this (a file, a hint with the file, CSS) is shown as plain text under the
 * result instead of as an escaped JSON string, so the model copies code exactly (no `\"` or `\n` to undo). */
const BLOCK_MIN_CHARS = 120;

function errorFromException(error: unknown): ToolResult {
  if (
    error &&
    typeof error === 'object' &&
    'getResponse' in error &&
    typeof error.getResponse === 'function'
  ) {
    const response = (error as { getResponse(): unknown }).getResponse();
    if (response && typeof response === 'object' && 'code' in response && 'message' in response) {
      const typed = response as { code: string; message: string; details?: { hint?: string } };
      return {
        ok: false,
        error: { code: typed.code, message: typed.message, hint: typed.details?.hint },
      };
    }
  }
  return {
    ok: false,
    error: {
      code: 'UNKNOWN',
      message: error instanceof Error ? error.message : 'Something went wrong making that change.',
    },
  };
}

/** A path in tool input, as zod reports it. */
type InputPath = readonly PropertyKey[];

function valueAt(root: unknown, path: InputPath): unknown {
  let value = root;
  for (const step of path) {
    if (!value || typeof value !== 'object') return undefined;
    value = (value as Record<PropertyKey, unknown>)[step];
  }
  return value;
}

function setAt(root: Record<PropertyKey, unknown>, path: InputPath, next: unknown): void {
  let parent: Record<PropertyKey, unknown> = root;
  for (const step of path.slice(0, -1)) {
    parent = parent[step] as Record<PropertyKey, unknown>;
  }
  parent[path.at(-1)!] = next;
}

/** Where the schema wanted a list or an object and got a string that looks like JSON of one. */
function jsonTextFields(
  rawArgs: unknown,
  issues: readonly z.core.$ZodIssue[],
): { path: InputPath; expected: 'array' | 'object'; text: string }[] {
  const seen = new Set<string>();
  const found: { path: InputPath; expected: 'array' | 'object'; text: string }[] = [];
  for (const issue of issues) {
    if (issue.code !== 'invalid_type' || issue.path.length === 0) continue;
    const expected =
      issue.expected === 'array'
        ? 'array'
        : issue.expected === 'object' || issue.expected === 'record'
          ? 'object'
          : null;
    const value = valueAt(rawArgs, issue.path);
    const key = issue.path.map(String).join('.');
    if (!expected || typeof value !== 'string' || seen.has(key)) continue;
    if (!(expected === 'array' ? /^\s*\[/ : /^\s*\{/).test(value)) continue;
    seen.add(key);
    found.push({ path: issue.path, expected, text: value });
  }
  return found;
}

const fitsShape = (value: unknown, expected: 'array' | 'object'): boolean =>
  expected === 'array'
    ? Array.isArray(value)
    : Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Two slips models make with tool input (seen 2026-10-10 with GLM 5.3 Flash, each costing the turn a step): a list
 * or object sent as a JSON string (`"edits": "[{…}]"`), and `edit_files` edits that leave out `path` when the call
 * names it once at the top. Returns repaired arguments, or null when there's nothing to repair.
 *
 * With the schema's `issues`, a string is read as JSON at any depth where the schema wanted a list or object, and
 * kept only when it reads as that shape; it's read forgivingly (`parseLooseJson`: an unescaped quote inside code or a
 * raw line break no longer throws a first build away). Without them, top-level JSON-looking strings are tried.
 */
export function repairToolArgs(
  rawArgs: unknown,
  issues?: readonly z.core.$ZodIssue[],
): Record<string, unknown> | null {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return null;
  }
  let changed = false;
  const args = structuredClone(rawArgs) as Record<string, unknown>;
  const candidates = issues
    ? jsonTextFields(args, issues)
    : Object.entries(args).flatMap(([key, value]) =>
        typeof value === 'string' && /^\s*[[{]/.test(value)
          ? [
              {
                path: [key],
                expected: value.trimStart().startsWith('[')
                  ? ('array' as const)
                  : ('object' as const),
                text: value,
              },
            ]
          : [],
      );
  for (const { path, expected, text } of candidates) {
    const parsed = parseLooseJson(text);
    if (parsed.ok && fitsShape(parsed.value, expected)) {
      setAt(args, path, parsed.value);
      changed = true;
    }
  }
  if (typeof args.path === 'string' && Array.isArray(args.edits)) {
    const path = args.path;
    args.edits = args.edits.map((edit: unknown) => {
      if (edit && typeof edit === 'object' && !('path' in edit)) {
        changed = true;
        return { path, ...edit };
      }
      return edit;
    });
  }
  return changed ? args : null;
}

/**
 * The error a model reads for input that still doesn't fit. Zod 4 also runs a list's length checks on the string
 * it got instead ("Too big: expected string to have <=20 characters" for `files` sent as text), which reads as a
 * second, unrelated problem: a size issue at a path that already has the wrong type is dropped. A field sent as
 * JSON text that can't be read says so, with where it broke, and what to send instead.
 */
export function invalidArgsMessage(rawArgs: unknown, error: z.ZodError): string {
  const wrongType = new Set(
    error.issues
      .filter((issue) => issue.code === 'invalid_type')
      .map((issue) => issue.path.map(String).join('.')),
  );
  const issues = error.issues.filter(
    (issue) =>
      !(
        (issue.code === 'too_big' || issue.code === 'too_small') &&
        wrongType.has(issue.path.map(String).join('.'))
      ),
  );
  const lines: string[] = [];
  const explained = new Set<string>();
  for (const { path, expected, text } of jsonTextFields(rawArgs, issues)) {
    const parsed = parseLooseJson(text);
    const name = path.map(String).join('.');
    explained.add(name);
    const shape = expected === 'array' ? 'a list' : 'an object';
    lines.push(
      parsed.ok
        ? `✖ ${name} arrived as text holding JSON of the wrong shape. Send ${name} as ${shape} itself, not a string.`
        : `✖ ${name} arrived as a string instead of ${shape}, and that string isn't valid JSON (${parsed.error}). Send ${name} as ${shape} itself, not a string, so nothing needs escaping.`,
    );
  }
  const rest = issues.filter(
    (issue) => !(issue.code === 'invalid_type' && explained.has(issue.path.map(String).join('.'))),
  );
  if (rest.length > 0) {
    lines.push(z.prettifyError(new z.ZodError(rest)));
  }
  return lines.join('\n');
}

/** Longest string limit that counts as a label (a plan step's title, an edit's reason), never code or copy. */
const LABEL_MAX = 500;

/**
 * BUILDER-QUALITY-PLAN BQ9 (third run, 2026-10-18): a label over its limit (`update_plan` titles over 80 characters
 * twice, an edit's `reason` over 200) cost a step each. When those are the only problems, they're cut to fit.
 * Returns the shortened arguments, or null when anything else is wrong.
 */
export function shortenLabels(args: unknown, issues: readonly z.core.$ZodIssue[]): unknown {
  const labels = issues.filter(
    (issue) =>
      issue.code === 'too_big' && issue.origin === 'string' && Number(issue.maximum) <= LABEL_MAX,
  );
  if (labels.length === 0 || labels.length !== issues.length) {
    return null;
  }
  const copy = structuredClone(args) as Record<PropertyKey, unknown>;
  for (const issue of labels) {
    const key = issue.path.at(-1);
    let parent: unknown = copy;
    for (const step of issue.path.slice(0, -1)) {
      parent = (parent as Record<PropertyKey, unknown>)[step];
    }
    const record = parent as Record<PropertyKey, unknown>;
    if (key === undefined || typeof record[key] !== 'string') {
      return null;
    }
    const max = Number((issue as { maximum: number | bigint }).maximum);
    record[key] = `${record[key].slice(0, max - 1).trimEnd()}…`;
  }
  return copy;
}

/** 2026-11-11 eval: a call whose only fault is a missing `summary` (the owner's label for the change) gets a plain one
 * instead of being thrown away with its records or files (a store's sample products were lost twice this way). */
const DEFAULT_SUMMARIES: Record<string, string> = {
  add_records: 'Added sample records',
  write_files: 'Updated your site',
  edit_files: 'Updated your site',
};

export function fillMissingSummary(
  args: unknown,
  issues: readonly z.core.$ZodIssue[],
  toolName: string,
): unknown {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const onlySummary = issues.every(
    (issue) =>
      issue.path.length === 1 &&
      issue.path[0] === 'summary' &&
      (args as Record<string, unknown>).summary === undefined,
  );
  if (issues.length === 0 || !onlySummary) return null;
  return { ...args, summary: DEFAULT_SUMMARIES[toolName] ?? 'Saved a change' };
}

/** CB21: the tool's top-level fields (`?` optional), so a model that sent an empty or half input sees what to send.
 * GLM sent update_theme `{}` three times in one first build, each time told only "expected object at theme". */
export function inputHint(schema: z.ZodType, rawArgs: unknown): string | undefined {
  try {
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const keys = Object.keys(json.properties ?? {});
    if (keys.length === 0) return undefined;
    const required = new Set(json.required ?? []);
    const fields = keys.map((key) => (required.has(key) ? key : `${key}?`)).join(', ');
    const empty =
      rawArgs === null ||
      rawArgs === undefined ||
      (typeof rawArgs === 'object' && Object.keys(rawArgs).length === 0);
    return `${empty ? 'The call arrived with no input at all. ' : ''}This tool takes { ${fields} }: send every required field, written out in full.`;
  } catch {
    return undefined;
  }
}

/** TEAMS-PLAN TM1.3: tools that do what only some people in a project may do, with the right each needs. Live
 * visitor records are checked where their environment is known (`app.tools.ts`), paid capabilities in
 * `enable_capability`. */
const TOOL_RIGHTS: Readonly<Record<string, ProjectRight>> = {
  publish_site: 'publish',
  start_domain_connection: 'domains',
  request_secret: 'secrets',
  list_secrets: 'secrets',
  list_orders: 'customers',
  update_store_settings: 'owner',
  create_ai_key: 'owner',
};

/** What the agent hears when the person chatting lacks the right: it tells them, and doesn't try another way. */
export function notAllowed(what: string): ToolFailure {
  return {
    ok: false,
    error: {
      code: 'NOT_ALLOWED',
      message: `The person you're working with can't ${what} in this project: only the owner can, or allow them to. Tell them to ask the owner, and don't try another way.`,
    },
  };
}

const RIGHT_WORDS: Readonly<Record<ProjectRight, string>> = {
  view: 'see it',
  chat: 'use the chat',
  edit: 'edit it',
  code: 'change its code',
  publish: 'publish it',
  customers: "see its customers' data",
  domains: 'change its domain',
  secrets: 'change its secrets',
  owner: 'do that',
};

function rightRefusal(name: string, ctx: ToolContext): ToolFailure | null {
  const right = TOOL_RIGHTS[name];
  return right && ctx.rights && !ctx.rights.has(right) ? notAllowed(RIGHT_WORDS[right]) : null;
}

/**
 * The execution wrapper every tool call goes through (B9.2.5): validates arguments against the tool's own
 * schema, never lets a tool throw past this point, and times/logs the call. Truncation for the model's
 * context happens separately, in `toToolMessageContent` — the full untruncated result is what gets persisted
 * and shown in the UI.
 */
export async function runTool(
  tool: AgentTool,
  ctx: ToolContext,
  rawArgs: unknown,
): Promise<ToolResult> {
  let parsed = tool.input.safeParse(rawArgs);
  // What the error is reported against: the repaired input when a repair read something, so a field that was fixed
  // isn't blamed again and what's still wrong inside it is named.
  let reported: { args: unknown; error: z.ZodError } | null = null;
  if (!parsed.success) {
    const repaired = repairToolArgs(rawArgs, parsed.error.issues);
    let retried = tool.input.safeParse(repaired ?? rawArgs);
    if (!retried.success) {
      const shortened = shortenLabels(repaired ?? rawArgs, retried.error.issues);
      retried = shortened ? tool.input.safeParse(shortened) : retried;
    }
    if (!retried.success) {
      const filled = fillMissingSummary(repaired ?? rawArgs, retried.error.issues, tool.name);
      retried = filled ? tool.input.safeParse(filled) : retried;
    }
    if (retried.success) {
      logger.warn(`tool.args_repaired name=${tool.name}`);
      parsed = retried;
    } else {
      reported = repaired
        ? { args: repaired, error: retried.error }
        : { args: rawArgs, error: parsed.error };
    }
  }
  if (!parsed.success) {
    const hint = inputHint(tool.input, rawArgs);
    return {
      ok: false,
      error: {
        code: 'INVALID_ARGS',
        message: invalidArgsMessage(reported?.args ?? rawArgs, reported?.error ?? parsed.error),
        ...(hint ? { hint } : {}),
      },
    };
  }

  const refused = rightRefusal(tool.name, ctx);
  if (refused) return refused;

  const start = Date.now();
  try {
    const result = await tool.execute(ctx, parsed.data);
    logger.log(
      `tool.executed name=${tool.name} ok=${result.ok} ms=${Date.now() - start}${result.ok ? '' : ` code=${result.error.code} message=${JSON.stringify(result.error.message.slice(0, 200))}`}`,
    );
    return result;
  } catch (error) {
    logger.error(
      `tool.error name=${tool.name} ms=${Date.now() - start} ${error instanceof Error ? error.message : String(error)}`,
    );
    return errorFromException(error);
  }
}

/** What the model sees for a tool's result — capped so one chatty tool can't blow the context budget. */
const UNTRUSTED_OPEN = '<untrusted_data>';
const UNTRUSTED_CLOSE = '</untrusted_data>';

function wrapAt(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0) {
    // EB9.1: rows and lists from an owner's database, as one block of JSON: names in them are outside text too.
    if (value !== null && typeof value === 'object') return wrapAt(JSON.stringify(value), path);
    // A closing tag inside the text can't end the wrapper early.
    return typeof value === 'string' && value.length > 0
      ? `${UNTRUSTED_OPEN}${value.replaceAll(UNTRUSTED_CLOSE, '</untrusted-data>')}${UNTRUSTED_CLOSE}`
      : value;
  }
  const [head = '', ...rest] = path;
  if (head === '*') {
    return Array.isArray(value) ? value.map((item) => wrapAt(item, rest)) : value;
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && head in value) {
    const record = value as Record<string, unknown>;
    return { ...record, [head]: wrapAt(record[head], rest) };
  }
  return value;
}

/** B9.4.7: one piece of outside text marked as data, outside a tool result (an attached file in the context, FA5.1). */
export function wrapUntrustedText(text: string): string {
  return wrapAt(text, []) as string;
}

/** B9.4.7: outside text in a tool result, marked as data for the model (see `AgentTool.untrustedFields`). */
export function wrapUntrusted(result: ToolResult, fields: readonly string[] = []): ToolResult {
  let wrapped: unknown = result;
  for (const field of fields) {
    wrapped = wrapAt(wrapped, field.split('.'));
  }
  return wrapped as ToolResult;
}

/** AQ1.2: the result with every long multi-line string swapped for a pointer, and those strings in order. */
function liftBlocks(result: ToolResult): {
  head: unknown;
  blocks: { key: string; text: string }[];
} {
  const blocks: { key: string; text: string }[] = [];
  const lift = (value: unknown, key: string, depth: number): unknown => {
    if (typeof value === 'string') {
      if (value.length > BLOCK_MIN_CHARS && value.includes('\n')) {
        blocks.push({ key, text: value });
        return `(shown below as "${key}")`;
      }
      return value;
    }
    if (depth > 6 || value === null || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item, index) => lift(item, `${key}[${index}]`, depth + 1));
    }
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([inner, item]) => [
        inner,
        lift(item, key ? `${key}.${inner}` : inner, depth + 1),
      ]),
    );
  };
  return { head: lift(result, '', 0), blocks };
}

export function toToolMessageContent(result: ToolResult, maxChars = MAX_RESULT_CHARS): string {
  const { head, blocks } = liftBlocks(result);
  const text = [
    JSON.stringify(head),
    ...blocks.map((block) => `\n----- ${block.key} -----\n${block.text}`),
  ].join('\n');
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}\n… [truncated: the result was ${text.length} characters. Ask for less: read_file with offset and limit, or a narrower search.]`;
}
