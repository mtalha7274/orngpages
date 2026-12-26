/**
 * GC10.3: a three-way merge by lines, as git does it: `null` when both sides changed the same place differently.
 * Small on purpose (a library would bring conflict markers we never want in a project). Changes that touch each other
 * count as the same place, and very long rewrites aren't compared at all: both then go to the owner.
 */

/** Longest-common-subsequence table size: about 2,000 changed lines on each side. */
const MAX_CELLS = 4_000_000;

const splitLines = (text: string): string[] => (text === '' ? [] : text.split(/(?<=\n)/));

/** For each base line, the index of the side's line it became, or -1; null when the comparison is too big. */
function match(base: readonly string[], side: readonly string[]): Int32Array | null {
  const matched = new Int32Array(base.length).fill(-1);
  let start = 0;
  while (start < base.length && start < side.length && base[start] === side[start]) {
    matched[start] = start;
    start += 1;
  }
  let baseEnd = base.length;
  let sideEnd = side.length;
  while (baseEnd > start && sideEnd > start && base[baseEnd - 1] === side[sideEnd - 1]) {
    baseEnd -= 1;
    sideEnd -= 1;
    matched[baseEnd] = sideEnd;
  }
  const rows = baseEnd - start;
  const columns = sideEnd - start;
  if ((rows + 1) * (columns + 1) > MAX_CELLS) return null;
  const width = columns + 1;
  const table = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        base[start + i] === side[start + j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < rows && j < columns;) {
    if (base[start + i] === side[start + j]) {
      matched[start + i] = start + j;
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i += 1;
    else j += 1;
  }
  return matched;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, index) => line === b[index]);

export function mergeLines(base: string, ours: string, theirs: string): string | null {
  const from = splitLines(base);
  const left = splitLines(ours);
  const right = splitLines(theirs);
  const toLeft = match(from, left);
  const toRight = match(from, right);
  if (!toLeft || !toRight) return null;

  const merged: string[] = [];
  let b = 0;
  let l = 0;
  let r = 0;
  while (b < from.length || l < left.length || r < right.length) {
    if (b < from.length && toLeft[b] === l && toRight[b] === r) {
      merged.push(from[b]!);
      b += 1;
      l += 1;
      r += 1;
      continue;
    }
    // Up to the next line all three share.
    let next = b;
    while (next < from.length && (toLeft[next] === -1 || toRight[next] === -1)) next += 1;
    const leftEnd = next < from.length ? toLeft[next]! : left.length;
    const rightEnd = next < from.length ? toRight[next]! : right.length;
    const was = from.slice(b, next);
    const mine = left.slice(l, leftEnd);
    const other = right.slice(r, rightEnd);
    if (same(mine, was)) merged.push(...other);
    else if (same(other, was) || same(mine, other)) merged.push(...mine);
    else return null;
    b = next;
    l = leftEnd;
    r = rightEnd;
  }
  return merged.join('');
}
