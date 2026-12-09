/**
 * BUILDER-ENHANCEMENTS EN5: an `edit_files` edit sent without `oldText`.
 *
 * The gaming-PC store build (production, 2026-11-09) sent the same edit five times with only `newText` (no path, no
 * oldText) and was cut off for repeating itself: a fifth of the build's cost and its last steps. When `newText` is a
 * whole element whose opening line is in exactly one place, that element is what the edit replaces
 * (`elementAnchor`). Otherwise the refusal shows the lines the edit most likely meant (`likelyRegion`), so the retry
 * can copy `oldText` from them the first time.
 */

/** Files an edit may target: site code, never notes or the managed scaffold's lock files. */
const EDITABLE_RE = /\.(?:tsx|ts|css|json)$/;
/** An element longer than this isn't guessed at. */
const MAX_ELEMENT_LINES = 80;

const indentOf = (line: string): string => /^[ \t]*/.exec(line)![0];

function edges(text: string): { first: string; last: string; lines: number } | null {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? { first: lines[0]!, last: lines.at(-1)!, lines: lines.length } : null;
}

export interface ElementAnchor {
  path: string;
  /** The element's current text, exactly as in the file. */
  oldText: string;
  /** 1-based lines it spans. */
  startLine: number;
  endLine: number;
}

/**
 * The one element `newText` replaces: its opening line (`<p className="lead">`) appears exactly once in the
 * candidate files, and `newText` ends with that element's closing tag, found below it at the same indentation.
 * Null whenever that isn't certain.
 */
export function elementAnchor(
  files: ReadonlyMap<string, string>,
  newText: string,
  path?: string,
): ElementAnchor | null {
  const ends = edges(newText);
  if (!ends) {
    return null;
  }
  const tag = /^<([A-Za-z][\w.]*)\b/.exec(ends.first)?.[1];
  // A whole element: opens on its first line, closes with its own tag on the last, and isn't self-closing.
  if (
    !tag ||
    ends.first.endsWith('/>') ||
    !ends.first.endsWith('>') ||
    ends.lines < 2 ||
    ends.last !== `</${tag}>`
  ) {
    return null;
  }
  const found: ElementAnchor[] = [];
  for (const [file, content] of files) {
    if ((path && file !== path) || !EDITABLE_RE.test(file)) {
      continue;
    }
    const lines = content.split('\n');
    for (const [index, line] of lines.entries()) {
      if (line.trim() !== ends.first) {
        continue;
      }
      const indent = indentOf(line);
      let end = -1;
      for (
        let next = index + 1;
        next < lines.length && next - index <= MAX_ELEMENT_LINES;
        next += 1
      ) {
        if (lines[next]!.trim() === ends.last && indentOf(lines[next]!) === indent) {
          end = next;
          break;
        }
      }
      // An opening line without its closing tag where expected is still a match: it makes the anchor ambiguous.
      found.push({
        path: file,
        oldText: end === -1 ? '' : lines.slice(index, end + 1).join('\n'),
        startLine: index + 1,
        endLine: end + 1,
      });
      if (found.length > 1) {
        return null;
      }
    }
  }
  const only = found[0];
  return only && only.oldText ? only : null;
}

function wordsOf(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9-]{3,}/g) ?? []);
}

export interface LikelyRegion {
  path: string;
  startLine: number;
  text: string;
}

/**
 * The lines `newText` most likely rewrites (the best-matching line across the candidate files, by its first lines'
 * words, with a few lines around it), or null when nothing is close.
 */
export function likelyRegion(
  files: ReadonlyMap<string, string>,
  newText: string,
  path?: string,
): LikelyRegion | null {
  const head = newText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2);
  const wanted = wordsOf(head.join(' '));
  if (wanted.size === 0) {
    return null;
  }
  let best = { path: '', line: -1, score: 0 };
  for (const [file, content] of files) {
    if ((path && file !== path) || !EDITABLE_RE.test(file)) {
      continue;
    }
    for (const [index, line] of content.split('\n').entries()) {
      const exact = head.includes(line.trim()) ? 1 : 0;
      const have = wordsOf(line);
      const shared = [...wanted].filter((word) => have.has(word)).length;
      const score = exact + shared / Math.max(wanted.size, have.size, 1);
      if (score > best.score) {
        best = { path: file, line: index, score };
      }
    }
  }
  if (best.score < 0.4) {
    return null;
  }
  const lines = files.get(best.path)!.split('\n');
  const start = Math.max(0, best.line - 3);
  return {
    path: best.path,
    startLine: start + 1,
    text: lines.slice(start, best.line + 9).join('\n'),
  };
}
