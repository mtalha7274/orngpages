import type { SitePage } from '@repo/shared';

/**
 * The interaction probe's rules, kept free of the browser so they can be tested: which controls it presses, what it
 * types into each field, which server answers count as a broken save, and how a problem reads for the builder and
 * for the owner. The browser side is `app-probe.service.ts`.
 *
 * Why: generated apps shipped buttons that looked fine but whose save the server refused (a meal planner's "Save
 * recipe" wrote to a collection that didn't exist; a book club's "Suggest a book" sent an account id where a member
 * record was expected). Nothing pressed them before the owner did.
 */

/** Pages opened at most, and the time the whole probe may take (the browser's start and the undo aside). */
export const PROBE_MAX_PAGES = 6;
export const PROBE_BUDGET_MS = 25_000;
/** Problems handed to the finish pass at most. */
export const PROBE_MAX_PROBLEMS = 6;

/** A page that needs a signed-out visitor (or signs one out): never opened by the probe. */
const SIGNED_OUT_PAGE_RE =
  /^\/(?:sign-?in|log-?in|sign-?up|register|join|auth|logout|log-?out|sign-?out|forgot(?:-password)?|reset(?:-password)?|verify|welcome|onboarding)(?:\/|$)/i;

/** Never pressed: deletes, sign-outs, money, and anything that ends or undoes something. */
const DESTRUCTIVE_RE =
  /\b(?:delete|remove|trash|discard|clear|reset|erase|wipe|sign\s*-?out|log\s*-?out|cancel|unsubscribe|subscribe|deactivate|close\s+account|archive|pay|payment|checkout|check\s*-?out|buy|purchase|order\s+now|place\s+order|upgrade|donate|tip|leave(?!\s+an?\b)|block|report|ban|kick|undo|reject|decline|dislike|refund|unfollow|unlike)\b/i;

/** A button that opens a form (or saves at once): add, new, create, suggest, save, book, post, send, invite, "+". */
const OPENER_RE =
  /^(?:\+|add|new|create|suggest|save|book|post|send|invite|submit|write|log|record|request|propose|schedule|reply|comment|review|rate)\b/i;

/** A simple action inside a list item: vote, like, RSVP, done, complete, settle… pressed once per kind. */
const ACTION_RE =
  /\b(vote|upvote|like|love|heart|favou?rite|star|save|bookmark|rsvp|going|attend|interested|join|done|complete|mark|tick|check\s*-?in|check\s+off|finish|settle|accept|approve|claim|follow|add)\b/i;

/** A form that signs someone in or up: never filled (it would sign the probe's member out). */
const AUTH_FORM_RE =
  /\b(?:sign\s*-?in|log\s*-?in|sign\s*-?up|register|create\s+(?:an\s+)?account|magic\s+link|send\s+(?:me\s+)?(?:a\s+)?(?:sign-?in\s+)?link|continue\s+with\s+email|password)\b/i;

/** In a dialog with no submit button, the one that saves. */
const SUBMIT_RE =
  /^(?:\+\s*)?(?:save|add|create|submit|send|post|book|suggest|confirm|done|invite|update|publish|share|request|reply|comment|rate|log|record|continue|ok)\b/i;

export function isSignedOutPage(path: string): boolean {
  return SIGNED_OUT_PAGE_RE.test(path);
}

export function isDestructive(text: string): boolean {
  return DESTRUCTIVE_RE.test(text);
}

export function isAuthForm(text: string): boolean {
  return AUTH_FORM_RE.test(text);
}

/** A control's words without icons, extra spaces or a leading "+" glyph's neighbours. */
export function controlText(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim().slice(0, 60);
}

/** What the page shows about one button (gathered in the browser). */
export interface ProbeButton {
  index: number;
  text: string;
  inForm: boolean;
  inDialog: boolean;
  inItem: boolean;
  inNav: boolean;
  disabled: boolean;
  /** `aria-haspopup="menu"` and the like: opens a menu, not a form. */
  menu: boolean;
}

export type ButtonRole =
  { role: 'opener' } | { role: 'action'; verb: string } | { role: 'skip'; why: string };

/** What the probe does with a button on the page as it opened. */
export function classifyButton(button: ProbeButton): ButtonRole {
  const text = controlText(button.text);
  if (!text) {
    return { role: 'skip', why: 'no name' };
  }
  if (button.disabled) {
    return { role: 'skip', why: 'disabled' };
  }
  if (isDestructive(text)) {
    return { role: 'skip', why: 'destructive' };
  }
  if (button.inForm || button.inDialog) {
    return { role: 'skip', why: 'inside a form' };
  }
  if (button.inNav) {
    return { role: 'skip', why: 'navigation' };
  }
  if (button.inItem) {
    const verb = ACTION_RE.exec(text)?.[1] ?? (OPENER_RE.test(text) ? text.split(' ')[0] : null);
    return verb
      ? { role: 'action', verb: verb.toLowerCase().replaceAll(/\s+/g, '') }
      : { role: 'skip', why: 'not a simple action' };
  }
  if (button.menu) {
    return { role: 'skip', why: 'opens a menu' };
  }
  return OPENER_RE.test(text) || text === '+'
    ? { role: 'opener' }
    : { role: 'skip', why: 'not an add button' };
}

/** Openers and one button per kind of list action, at most `maxOpeners` and `maxActions` of each. */
export function planButtons(
  buttons: readonly ProbeButton[],
  { maxOpeners = 3, maxActions = 4 }: { maxOpeners?: number; maxActions?: number } = {},
): { openers: ProbeButton[]; actions: ProbeButton[] } {
  const openers: ProbeButton[] = [];
  const actions: ProbeButton[] = [];
  const openerNames = new Set<string>();
  const verbs = new Set<string>();
  for (const button of buttons) {
    const role = classifyButton(button);
    if (role.role === 'opener' && openers.length < maxOpeners) {
      const name = controlText(button.text).toLowerCase();
      if (!openerNames.has(name)) {
        openerNames.add(name);
        openers.push(button);
      }
    } else if (role.role === 'action' && actions.length < maxActions && !verbs.has(role.verb)) {
      verbs.add(role.verb);
      actions.push(button);
    }
  }
  return { openers, actions };
}

/** In a dialog or a form with no submit button: the button that saves, if any. */
export function submitButton(buttons: readonly ProbeButton[]): ProbeButton | null {
  return (
    buttons.find(
      (button) =>
        !button.disabled &&
        SUBMIT_RE.test(controlText(button.text)) &&
        !isDestructive(controlText(button.text)),
    ) ?? null
  );
}

/** One field of a form, as the browser describes it. */
export interface ProbeField {
  key: string;
  tag: 'input' | 'textarea' | 'select' | 'combobox';
  type: string;
  name: string;
  label: string;
  placeholder: string;
  value: string;
  checked: boolean;
  required: boolean;
  min: string;
  max: string;
  step: string;
  maxLength: number;
  pattern: string;
  options: { value: string; text: string; disabled: boolean }[];
}

export type FieldFill =
  | { key: string; action: 'fill'; value: string }
  | { key: string; action: 'select'; value: string }
  | { key: string; action: 'check' }
  | { key: string; action: 'pick' }
  | { key: string; action: 'skip' };

const DAY_MS = 86_400_000;

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** A date a week from `today`, inside the field's own min and max. */
function dateWithin(field: ProbeField, today: Date): string {
  let value = isoDay(new Date(today.getTime() + 7 * DAY_MS));
  if (field.min && /^\d{4}-\d{2}-\d{2}/.test(field.min) && value < field.min.slice(0, 10)) {
    value = field.min.slice(0, 10);
  }
  if (field.max && /^\d{4}-\d{2}-\d{2}/.test(field.max) && value > field.max.slice(0, 10)) {
    value = field.max.slice(0, 10);
  }
  return value;
}

function timeWithin(field: ProbeField): string {
  let value = '18:30';
  if (/^\d{2}:\d{2}/.test(field.min) && value < field.min.slice(0, 5))
    value = field.min.slice(0, 5);
  if (/^\d{2}:\d{2}/.test(field.max) && value > field.max.slice(0, 5))
    value = field.max.slice(0, 5);
  return value;
}

/** A plausible number by what the field is about, inside its min, max and step. */
function numberFor(field: ProbeField, hint: string): string {
  let value = /price|amount|cost|total|budget|fee|salary|pay/.test(hint)
    ? 12
    : /qty|quantity|count|guests?|people|servings|seats|players|copies|number of/.test(hint)
      ? 2
      : /rating|stars|score/.test(hint)
        ? 4
        : /\bage\b/.test(hint)
          ? 30
          : 1;
  const min = Number.parseFloat(field.min);
  const max = Number.parseFloat(field.max);
  if (Number.isFinite(min) && value < min) value = min;
  if (Number.isFinite(max) && value > max) value = max;
  const step = Number.parseFloat(field.step);
  if (Number.isFinite(step) && step > 0) {
    const base = Number.isFinite(min) ? min : 0;
    value = base + Math.round((value - base) / step) * step;
    if (Number.isFinite(max) && value > max) value -= step;
  }
  return String(Number(value.toFixed(6)));
}

/** Plain text by what the field asks for (its name, label and placeholder). */
function textFor(field: ProbeField, hint: string, today: Date): string {
  if (/e-?mail/.test(hint)) return 'probe@example.com';
  if (/phone|mobile|tel\b|whatsapp/.test(hint)) return '+15555550100';
  if (/url|website|link|https?/.test(hint)) return 'https://example.com';
  if (/first\s*name|given/.test(hint)) return 'Sam';
  if (/last\s*name|surname|family/.test(hint)) return 'Taylor';
  if (/\bname\b|full\s*name|your name|who/.test(hint)) return 'Sam Taylor';
  if (/title|subject|headline/.test(hint)) return 'Weekend plan';
  if (/address|street/.test(hint)) return '12 High Street';
  if (/city|town/.test(hint)) return 'Springfield';
  if (/zip|post\s*code|postal/.test(hint)) return '12345';
  if (/country/.test(hint)) return 'United States';
  if (/price|amount|cost|total|budget/.test(hint)) return '12';
  if (/qty|quantity|count|guests?|servings|people/.test(hint)) return '2';
  if (/\bdate\b|\bday\b|\bwhen\b/.test(hint)) return dateWithin(field, today);
  if (/tag|keyword/.test(hint)) return 'weekend';
  if (/emoji|icon/.test(hint)) return '🙂';
  if (/author|writer/.test(hint)) return 'Jane Austen';
  if (/book/.test(hint)) return 'Pride and Prejudice';
  if (/recipe|dish|meal|food/.test(hint)) return 'Lemon pasta';
  return 'Sample entry';
}

const TEXTAREA_VALUE = 'A quick note from the app check: it works and reads well.';

function fits(field: ProbeField, value: string): string {
  return field.maxLength > 0 && value.length > field.maxLength
    ? value.slice(0, field.maxLength)
    : value;
}

/** A pattern the value has to match; a pattern that doesn't compile is ignored, as browsers do. */
function matches(pattern: string, value: string): boolean {
  try {
    return new RegExp(`^(?:${pattern})$`, 'v').test(value);
  } catch {
    try {
      return new RegExp(`^(?:${pattern})$`).test(value);
    } catch {
      return true;
    }
  }
}

/** The first option someone would pick: not empty, not disabled, not a "Choose…" prompt. */
function firstRealOption(field: ProbeField): string | null {
  const option = field.options.find(
    (each) =>
      !each.disabled &&
      each.value !== '' &&
      !/^(?:select|choose|pick|--|\u2014)/i.test(each.text.trim()),
  );
  return option?.value ?? null;
}

/** What goes in one field: plausible by type, inside its limits. A field that already has a value keeps it. */
export function fillValue(field: ProbeField, today: Date = new Date()): FieldFill {
  const { key } = field;
  const type = field.type.toLowerCase();
  const hint = `${field.name} ${field.label} ${field.placeholder}`.toLowerCase();
  if (field.tag === 'select') {
    if (field.value && field.options.some((each) => each.value === field.value && each.value)) {
      return { key, action: 'skip' };
    }
    const value = firstRealOption(field);
    return value === null ? { key, action: 'skip' } : { key, action: 'select', value };
  }
  if (field.tag === 'combobox') {
    return { key, action: 'pick' };
  }
  if (type === 'checkbox' || type === 'radio') {
    return field.checked ? { key, action: 'skip' } : { key, action: 'check' };
  }
  if (
    ['file', 'hidden', 'submit', 'button', 'reset', 'image', 'search', 'password'].includes(type)
  ) {
    return { key, action: 'skip' };
  }
  if (field.value.trim() !== '') {
    return { key, action: 'skip' };
  }
  let value: string;
  if (field.tag === 'textarea') {
    value = TEXTAREA_VALUE;
  } else {
    switch (type) {
      case 'email':
        value = 'probe@example.com';
        break;
      case 'tel':
        value = '+15555550100';
        break;
      case 'url':
        value = 'https://example.com';
        break;
      case 'number':
      case 'range':
        value = numberFor(field, hint);
        break;
      case 'date':
        value = dateWithin(field, today);
        break;
      case 'time':
        value = timeWithin(field);
        break;
      case 'datetime-local':
        value = `${dateWithin(field, today)}T${timeWithin(field)}`;
        break;
      case 'month':
        value = dateWithin(field, today).slice(0, 7);
        break;
      case 'week': {
        const day = new Date(`${dateWithin(field, today)}T00:00:00Z`);
        const start = Date.UTC(day.getUTCFullYear(), 0, 1);
        const week = Math.min(52, Math.max(1, Math.ceil((day.getTime() - start) / DAY_MS / 7)));
        value = `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
        break;
      }
      case 'color':
        value = '#3366ff';
        break;
      default:
        value = textFor(field, hint, today);
    }
  }
  if (field.pattern && !matches(field.pattern, value)) {
    const fallback = ['12345', '1', 'Sample', 'ABC123', 'sample'].find((candidate) =>
      matches(field.pattern, candidate),
    );
    value = fallback ?? value;
  }
  return { key, action: 'fill', value: fits(field, value) };
}

/** Every field's fill, with one checkbox or radio per group (the first), as a person filling it in would. */
export function planFills(fields: readonly ProbeField[], today: Date = new Date()): FieldFill[] {
  const groups = new Set<string>();
  return fields.map((field) => {
    const type = field.type.toLowerCase();
    if ((type === 'checkbox' || type === 'radio') && field.name) {
      const group = `${type}:${field.name}`;
      if (groups.has(group)) {
        return { key: field.key, action: 'skip' };
      }
      groups.add(group);
      if (type === 'radio' && fields.some((other) => other.name === field.name && other.checked)) {
        return { key: field.key, action: 'skip' };
      }
    }
    return fillValue(field, today);
  });
}

/** A write to the app's API: a record created, changed or deleted, or an action run. Reads (`/query`) aren't. */
export interface ProbeTarget {
  kind: 'collection' | 'action';
  name: string;
  method: string;
}

export function writeTarget(method: string, url: string): ProbeTarget | null {
  const upper = method.toUpperCase();
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(upper)) {
    return null;
  }
  let path: string;
  try {
    path = new URL(url, 'http://probe.invalid').pathname;
  } catch {
    return null;
  }
  const collection = /^\/_api\/v1\/collections\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (collection) {
    if (collection[2] === 'query') {
      return null;
    }
    return { kind: 'collection', name: decodeURIComponent(collection[1]!), method: upper };
  }
  const action = /^\/_api\/v1\/actions\/([^/]+)\/?$/.exec(path);
  return action ? { kind: 'action', name: decodeURIComponent(action[1]!), method: upper } : null;
}

/** A request the probe lets through to the server: a page, an asset, a read, or a record or action write. Anything
 * else that changes something (signing out, a lead form, an upload, a checkout) is answered in the browser. */
export function mayReachServer(method: string, url: string, origin: string): boolean {
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') {
    return true;
  }
  if (!url.startsWith(origin)) {
    return false;
  }
  const path = new URL(url).pathname;
  return (
    writeTarget(upper, url) !== null || /^\/_api\/v1\/collections\/[^/]+\/query\/?$/.test(path)
  );
}

/** The server's own words from an error body (`{ message }`, a list of messages, or `{ error: { message } }`). */
export function serverMessage(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body
      .replaceAll(/<[^>]+>/g, ' ')
      .replaceAll(/\s+/g, ' ')
      .trim()
      .slice(0, 300);
  }
  if (parsed && typeof parsed === 'object') {
    const record = parsed as { message?: unknown; error?: unknown };
    const nested =
      record.error && typeof record.error === 'object'
        ? (record.error as { message?: unknown }).message
        : undefined;
    const message = nested ?? record.message ?? record.error;
    if (Array.isArray(message)) {
      return message.map(String).join('; ').slice(0, 300);
    }
    if (typeof message === 'string') {
      return message.slice(0, 300);
    }
  }
  return body.slice(0, 300);
}

/**
 * A refusal the app means to give, not a broken save: too many requests, a clash (a slot already booked, a duplicate,
 * a full collection) and an action's own check failing with the message the app wrote for it ("You already voted").
 */
export function isIntendedRefusal(
  status: number,
  message: string,
  appMessages: ReadonlySet<string>,
): boolean {
  return (
    status === 429 ||
    status === 409 ||
    message === 'Action precondition failed' ||
    appMessages.has(message.trim())
  );
}

/** Every `message` an app's actions give when their own check fails (`app/actions.json`). */
export function actionMessages(actionsJson: string | undefined): Set<string> {
  const messages = new Set<string>();
  if (!actionsJson) {
    return messages;
  }
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'message' && typeof inner === 'string') {
          messages.add(inner.trim());
        } else {
          walk(inner);
        }
      }
    }
  };
  try {
    walk(JSON.parse(actionsJson));
  } catch {
    // An unreadable file has no messages.
  }
  return messages;
}

/** What the probe found: a save the server refused, or an error thrown right after a press. */
export interface ProbeProblem {
  path: string;
  /** The page's title in site.json, for the owner's words. */
  title?: string;
  /** The control's words; null when the page did it on its own as it opened. */
  control: string | null;
  kind: 'refused' | 'error';
  target?: ProbeTarget;
  status?: number;
  message: string;
}

/** One problem per place, control, target and message. */
export function problemKey(problem: ProbeProblem): string {
  return [
    problem.path,
    problem.control ?? '',
    problem.kind,
    problem.target ? `${problem.target.kind}:${problem.target.name}` : '',
    problem.message,
  ].join('|');
}

function targetWords(target: ProbeTarget): string {
  if (target.kind === 'action') {
    return `running the "${target.name}" action`;
  }
  switch (target.method) {
    case 'POST':
      return `saving a new record in "${target.name}"`;
    case 'DELETE':
      return `deleting a record in "${target.name}"`;
    default:
      return `changing a record in "${target.name}"`;
  }
}

/** The one instruction a refusal needs, from the server's own message. */
export function probeHint(problem: ProbeProblem): string {
  if (problem.kind === 'error') {
    return 'Fix the code behind it so it works, and show a clear message if a save can fail.';
  }
  const message = problem.message;
  const name = problem.target?.name ?? '';
  if (/collection not found/i.test(message)) {
    return `The app has no "${name}" collection: save to a collection the app has, or add "${name}" to the app's data (app/schema.json).`;
  }
  if (/action not available/i.test(message)) {
    return `There's no "${name}" action a signed-in member may run: call an action the app has, or add it to app/actions.json with the member's role.`;
  }
  if (/operation not permitted|visitor writes require/i.test(message)) {
    return "The data's rules don't let a signed-in member do this: change the rule (or the collection's kind), or show the control only to the people who may use it.";
  }
  const field = /^Cannot write (\S+)/.exec(message)?.[1];
  if (field) {
    return `${field} can't be written from a page (read-only, hidden or limited to some people): stop sending it, or change the field.`;
  }
  if ((problem.status ?? 0) >= 500) {
    return 'Make the page send what the server expects, or change what it saves.';
  }
  return 'Make the page send what the field expects, or change the field.';
}

/** The line the finish pass reads (builder words, with the server's own message). */
export function probeProblemLine(problem: ProbeProblem): string {
  const control = problem.control ? `"${problem.control}"` : 'opening the page';
  if (problem.kind === 'error') {
    return `On ${problem.path}, ${problem.control ? `pressing ${control}` : control} threw an error in the browser: ${problem.message}. ${probeHint(problem)}`;
  }
  const what = problem.target ? ` (${targetWords(problem.target)})` : '';
  const message = problem.message.replace(/[.\s]+$/, '');
  return `On ${problem.path}, ${control} was refused by the server${what}: ${message}. ${probeHint(problem)}`;
}

/** The page as the owner knows it: its title ("the Books page"), else its address. */
function pageName(problem: ProbeProblem): string {
  const title = problem.title?.trim();
  return title ? `the ${title} page` : problem.path === '/' ? 'the home page' : problem.path;
}

/** The "Not done yet" item for a problem the fix didn't clear, in the owner's words. */
export function probeOwnerLine(problem: ProbeProblem): string {
  if (!problem.control) {
    return problem.kind === 'error'
      ? `${capitalise(pageName(problem))} shows an error when it opens`
      : `${capitalise(pageName(problem))} can't save what it tries to when it opens`;
  }
  return problem.kind === 'error'
    ? `The "${problem.control}" button on ${pageName(problem)} shows an error`
    : `The "${problem.control}" button on ${pageName(problem)} doesn't save yet`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Which app pages the probe opens: app screens without a parameter, not the ones for signed-out visitors, home first,
 * at most `PROBE_MAX_PAGES`. Every one when the app's data files or the site map changed; else the changed ones.
 */
export function probePaths(
  pages: readonly Pick<SitePage, 'path' | 'render'>[],
  changedPages: readonly string[],
  changedFiles: Iterable<string>,
): string[] {
  const appPages = pages
    .filter(
      (page) => page.render === 'app' && !page.path.includes(':') && !isSignedOutPage(page.path),
    )
    .map((page) => page.path);
  const changed = [...changedFiles];
  // A theme or copy-only change elsewhere can't break a save.
  if (!changed.some((path) => /^(?:src|app)\//.test(path) || path === 'site.json')) {
    return [];
  }
  const all = changed.some((path) => path.startsWith('app/') || path === 'site.json');
  const chosen = all ? appPages : appPages.filter((path) => changedPages.includes(path));
  return chosen.toSorted((a, b) => (a === '/' ? -1 : b === '/' ? 1 : 0)).slice(0, PROBE_MAX_PAGES);
}
