import { describe, expect, it } from 'vitest';
import { mergeLines } from './merge-lines';

const text = (...lines: string[]) => lines.map((line) => `${line}\n`).join('');
const lines = (prefix: string) =>
  Array.from({ length: 2_500 }, (_, index) => `${prefix}${index}\n`).join('');
const BASE = text('a', 'b', 'c', 'd', 'e');

describe('mergeLines (GC11.3)', () => {
  it('keeps both sides when they changed different places', () => {
    expect(
      mergeLines(BASE, text('A', 'b', 'c', 'd', 'e'), text('a', 'b', 'c', 'd', 'E', 'f')),
    ).toBe(text('A', 'b', 'c', 'd', 'E', 'f'));
    expect(mergeLines(BASE, text('b', 'c', 'd', 'e'), text('a', 'b', 'c', 'new', 'd', 'e'))).toBe(
      text('b', 'c', 'new', 'd', 'e'),
    );
  });

  it('gives back the changed side when only one changed, byte for byte', () => {
    const theirs = 'a\r\nb\nc\nno newline at the end';
    expect(mergeLines(BASE, BASE, theirs)).toBe(theirs);
    expect(mergeLines(BASE, theirs, BASE)).toBe(theirs);
    expect(mergeLines(BASE, theirs, theirs)).toBe(theirs);
    expect(mergeLines(BASE, BASE, '')).toBe('');
  });

  it('is a conflict when the same or touching lines changed differently', () => {
    expect(
      mergeLines(BASE, text('a', 'X', 'c', 'd', 'e'), text('a', 'Y', 'c', 'd', 'e')),
    ).toBeNull();
    expect(
      mergeLines(BASE, text('a', 'X', 'c', 'd', 'e'), text('a', 'b', 'Y', 'd', 'e')),
    ).toBeNull();
    expect(mergeLines(BASE, `${BASE}one\n`, `${BASE}two\n`)).toBeNull();
    expect(mergeLines('', 'one\n', 'two\n')).toBeNull();
  });

  it('takes the same change on both sides once', () => {
    const both = text('a', 'B', 'c', 'd', 'e');
    expect(mergeLines(BASE, both, text('a', 'B', 'c', 'd', 'E'))).toBe(
      text('a', 'B', 'c', 'd', 'E'),
    );
  });

  it('does not compare rewrites too big to tell apart', () => {
    expect(mergeLines(lines('a'), lines('b'), lines('c'))).toBeNull();
  });
});
