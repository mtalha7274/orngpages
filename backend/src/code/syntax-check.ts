import { type Message, transform } from 'esbuild';
import type { CodeDiagnostic } from '@repo/shared';

/**
 * BUILDER-ENHANCEMENTS EN5 (bolt.diy's idea): a cheap syntax check of the changed files before the full build. Each
 * file is parsed on its own with esbuild (milliseconds), so a write that doesn't parse is refused before the bundle,
 * Tailwind, the type check and the render, with every changed file's syntax errors in one report.
 *
 * The parse is also an oracle for repairs that would be too risky blind: the HTML habits a model brings into JSX
 * (`<br>`, `<!-- -->`, a bare `>` or `}` in text). A repair is made only at the
 * place esbuild reports, and kept only when the file then parses; otherwise the file is left exactly as written.
 * Nothing here touches what the build bans (the bundler checks the final text).
 */

const SCRIPT_RE = /\.tsx?$/;
/** Repairs per file before giving up (each fixes one reported place). */
const MAX_REPAIRS = 12;
/** HTML elements that never have children; JSX needs them self-closed. */
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

async function parseErrors(source: string, path: string): Promise<Message[]> {
  try {
    await transform(source, {
      loader: path.endsWith('.tsx') ? 'tsx' : 'ts',
      jsx: 'automatic',
      target: 'es2022',
      logLevel: 'silent',
    });
    return [];
  } catch (error) {
    const errors = (error as { errors?: Message[] }).errors;
    return errors && errors.length > 0
      ? errors
      : [{ text: String(error), location: null } as unknown as Message];
  }
}

/** esbuild's location (1-based line, 0-based column in UTF-8 bytes) as an index into `source`. */
function offsetOf(source: string, message: Message): number | null {
  const location = message.location;
  if (!location) {
    return null;
  }
  const lines = source.split('\n');
  const line = lines[location.line - 1];
  if (line === undefined) {
    return null;
  }
  let offset = 0;
  for (let index = 0; index < location.line - 1; index += 1) {
    offset += lines[index]!.length + 1;
  }
  return offset + Buffer.from(line).subarray(0, location.column).toString('utf8').length;
}

/** The index just past a tag's closing `>`, skipping `>` inside quotes and `{…}` (`onClick={() => x}`). */
function tagEnd(source: string, from: number): number | null {
  let depth = 0;
  let quote: string | null = null;
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) {
      if (char === quote) {
        quote = null;
      }
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0) {
      return index + 1;
    } else if (char === '<' && depth === 0) {
      return null;
    }
  }
  return null;
}

type Repair = (source: string, error: Message) => string | null;

/** `a -> b` or a stray `}` in JSX text: esbuild names the character and where it is. */
const jsxTextChar: Repair = (source, error) => {
  const char = /^The character "([>}])" is not valid inside a JSX element/.exec(error.text)?.[1];
  const at = char ? offsetOf(source, error) : null;
  if (at === null || source[at] !== char) {
    return null;
  }
  return `${source.slice(0, at)}{'${char}'}${source.slice(at + 1)}`;
};

/** `<!-- note -->` in JSX (reported at its `!`) becomes `{/* note *\/}`. */
const htmlComment: Repair = (source, error) => {
  const at = offsetOf(source, error);
  if (at === null || !source.startsWith('<!--', at - 1)) {
    return null;
  }
  const end = source.indexOf('-->', at + 3);
  if (end === -1) {
    return null;
  }
  const body = source.slice(at + 3, end).replaceAll('*/', '* /');
  return `${source.slice(0, at - 1)}{/*${body}*/}${source.slice(end + 3)}`;
};

/** `<br>` or `<img …>` left open: the next closing tag "does not match opening "br" tag". The last such open tag
 * before the reported place gets its `/>`. */
const voidTag: Repair = (source, error) => {
  const tag = /does not match opening "(\w+)" tag/.exec(error.text)?.[1];
  const at = tag && VOID_TAGS.has(tag.toLowerCase()) ? offsetOf(source, error) : null;
  if (at === null) {
    return null;
  }
  const opening = new RegExp(`<${tag}\\b`, 'g');
  let start = -1;
  for (const match of source.slice(0, at).matchAll(opening)) {
    start = match.index;
  }
  const end = start === -1 ? null : tagEnd(source, start + tag!.length + 1);
  if (end === null || source[end - 2] === '/') {
    return null;
  }
  const before = source.slice(0, end - 1).trimEnd();
  return `${before} />${source.slice(end)}`;
};

const REPAIRS: Repair[] = [jsxTextChar, htmlComment, voidTag];

/** Where an error sits, to tell whether a repair moved the parse further on. */
function position(errors: Message[]): number {
  const first = errors[0]?.location;
  return first ? first.line * 100_000 + first.column : -1;
}

/** The parse got further: no errors, the first one later in the file, or a different one at the same place (a
 * second unclosed `<br>` reported where the first was). Every round is bounded by MAX_REPAIRS, and a result is kept
 * only when the file parses in the end. */
function progressed(before: Message[], after: Message[]): boolean {
  return (
    after.length === 0 ||
    position(after) > position(before) ||
    (position(after) === position(before) &&
      after[0]!.text !== before[0]!.text &&
      after.length <= before.length)
  );
}

/** `source` repaired so it parses, or null when the repairs can't get it there. */
export async function repairedSyntax(source: string, path: string): Promise<string | null> {
  let current = source;
  let errors = await parseErrors(current, path);
  for (let round = 0; round < MAX_REPAIRS && errors.length > 0; round += 1) {
    let moved = false;
    for (const repair of REPAIRS) {
      const candidate = repair(current, errors[0]!);
      if (candidate === null || candidate === current) {
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- one parse per repair, a handful at most
      const next = await parseErrors(candidate, path);
      if (progressed(errors, next)) {
        current = candidate;
        errors = next;
        moved = true;
        break;
      }
    }
    if (!moved) {
      return null;
    }
  }
  return errors.length === 0 && current !== source ? current : null;
}

function toDiagnostic(path: string, error: Message): CodeDiagnostic {
  const lineText = error.location?.lineText.trim();
  return {
    file: path,
    line: error.location?.line ?? null,
    column: error.location ? error.location.column + 1 : null,
    message: lineText ? `${error.text} (in: ${lineText.slice(0, 160)})` : error.text,
  };
}

export interface SyntaxCheck {
  /** Files repaired in place so they parse. */
  repaired: string[];
  /** Syntax errors left in the checked files: the first of each file (esbuild's later ones cascade from it). */
  diagnostics: CodeDiagnostic[];
}

/**
 * Parses each changed .ts/.tsx file; with `repair`, a file that doesn't parse is repaired in `files` when the repairs
 * above make it parse. Files `isLocked` says the AI can't change are checked but never repaired.
 */
export async function checkSyntax(
  files: Map<string, string>,
  paths: Iterable<string>,
  { repair, isLocked = () => false }: { repair: boolean; isLocked?: (path: string) => boolean },
): Promise<SyntaxCheck> {
  const checked = [...new Set(paths)].filter((path) => SCRIPT_RE.test(path) && files.has(path));
  const results = await Promise.all(
    checked.map(async (path) => {
      const source = files.get(path)!;
      const errors = await parseErrors(source, path);
      if (errors.length === 0) {
        return { path, errors, fixed: null };
      }
      const fixed = repair && !isLocked(path) ? await repairedSyntax(source, path) : null;
      return { path, errors: fixed === null ? errors.slice(0, 1) : [], fixed };
    }),
  );
  const repaired: string[] = [];
  const diagnostics: CodeDiagnostic[] = [];
  for (const { path, errors, fixed } of results) {
    if (fixed !== null) {
      files.set(path, fixed);
      repaired.push(path);
    }
    diagnostics.push(...errors.map((error) => toDiagnostic(path, error)));
  }
  return { repaired, diagnostics };
}
