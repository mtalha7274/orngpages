import { THEME_PATH } from '@repo/shared';
import type { CodeVersionFileChange } from '../database/entities';

const MAX_TEXT = 140;

/** Visible text of JSX lines: tags and expressions dropped, whitespace collapsed. */
function visibleText(lines: string[]): string {
  return lines
    .join(' ')
    .replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/\{\s*['"`]?|['"`]?\s*\}/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  return { removed: a.slice(start, endA), added: b.slice(start, endB) };
}

function themeDiff(before: string, after: string): { before: string; after: string } | null {
  try {
    const a = JSON.parse(before) as {
      colors: Record<string, string>;
      fonts: Record<string, string>;
    };
    const b = JSON.parse(after) as typeof a;
    const keys = Object.keys(b.colors).filter((key) => a.colors[key] !== b.colors[key]);
    const fonts = Object.keys(b.fonts).filter((key) => a.fonts[key] !== b.fonts[key]);
    if (keys.length === 0 && fonts.length === 0) {
      return null;
    }
    return {
      before: [
        ...keys.map((k) => `${k} ${a.colors[k]}`),
        ...fonts.map((k) => `${k} font ${a.fonts[k]}`),
      ].join(', '),
      after: [
        ...keys.map((k) => `${k} ${b.colors[k]}`),
        ...fonts.map((k) => `${k} font ${b.fonts[k]}`),
      ].join(', '),
    };
  } catch {
    return null;
  }
}

/** C5.2: a readable before/after for a step row, from a code version's diff. Only when it's short, human
 * text (a headline, a price, a colour); otherwise null and the summary speaks for itself. */
export function describeCodeChange(files: CodeVersionFileChange[]): {
  before: string | null;
  after: string | null;
} {
  if (files.length !== 1) {
    return { before: null, after: null };
  }
  const [change] = files;
  if (!change?.before || !change.after) {
    return { before: null, after: null };
  }
  if (change.path === THEME_PATH) {
    return themeDiff(change.before, change.after) ?? { before: null, after: null };
  }
  const { removed, added } = changedLines(change.before, change.after);
  const before = visibleText(removed);
  const after = visibleText(added);
  if (
    !before ||
    !after ||
    before === after ||
    before.length > MAX_TEXT ||
    after.length > MAX_TEXT
  ) {
    return { before: null, after: null };
  }
  return { before, after };
}
