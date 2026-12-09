import { describe, expect, it } from 'vitest';
import {
  approxTokens,
  decodeTextBytes,
  MAX_TEXT_FILE_BYTES,
  MAX_TEXT_FILE_CHARS,
  normalizeText,
  textFileKind,
  textOutline,
} from './text-attachment';
import { SubmitMessageRequestSchema } from './runs';

/** Node has it; this package is compiled without the DOM or Node types. */
declare const TextEncoder: new () => { encode(input: string): Uint8Array };

const utf8 = (text: string) => new TextEncoder().encode(text);

function utf16le(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    bytes[index * 2] = code & 0xff;
    bytes[index * 2 + 1] = code >> 8;
  }
  return bytes;
}

function utf16be(text: string): Uint8Array {
  const le = utf16le(text);
  const be = new Uint8Array(le.length);
  for (let index = 0; index < le.length; index += 2) {
    be[index] = le[index + 1]!;
    be[index + 1] = le[index]!;
  }
  return be;
}

const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

describe('textFileKind (FA0.1)', () => {
  it('reads the kind from the extension, any case', () => {
    expect(textFileKind('menu.md')).toBe('markdown');
    expect(textFileKind('Brief.MARKDOWN')).toBe('markdown');
    expect(textFileKind('notes.txt')).toBe('text');
    expect(textFileKind('prices.csv')).toBe('csv');
    expect(textFileKind('data.json')).toBe('json');
  });

  it('refuses other files', () => {
    expect(textFileKind('photo.png')).toBeNull();
    expect(textFileKind('brief.pdf')).toBeNull();
    expect(textFileKind('README')).toBeNull();
    expect(textFileKind('archive.md.zip')).toBeNull();
  });
});

describe('decodeTextBytes (FA2.1)', () => {
  it('reads UTF-8 with a byte order mark', () => {
    const result = decodeTextBytes(join(new Uint8Array([0xef, 0xbb, 0xbf]), utf8('Café menu\n')));
    expect(result).toEqual({ ok: true, text: 'Café menu\n', encoding: 'utf-8' });
  });

  it('reads UTF-16 LE and BE with a byte order mark', () => {
    expect(decodeTextBytes(join(new Uint8Array([0xff, 0xfe]), utf16le('Hours: 9 to 5')))).toEqual({
      ok: true,
      text: 'Hours: 9 to 5',
      encoding: 'utf-16le',
    });
    expect(decodeTextBytes(join(new Uint8Array([0xfe, 0xff]), utf16be('Hours: 9 to 5')))).toEqual({
      ok: true,
      text: 'Hours: 9 to 5',
      encoding: 'utf-16be',
    });
  });

  it('reads strict UTF-8 without a byte order mark', () => {
    expect(decodeTextBytes(utf8('# Menu\n\nCrème brûlée, €8\n'))).toEqual({
      ok: true,
      text: '# Menu\n\nCrème brûlée, €8\n',
      encoding: 'utf-8',
    });
  });

  it('reads UTF-16 without a byte order mark by where the NUL bytes fall', () => {
    const text = 'Pool cleaning, weekly visits\n';
    expect(decodeTextBytes(utf16le(text))).toEqual({ ok: true, text, encoding: 'utf-16le' });
    expect(decodeTextBytes(utf16be(text))).toEqual({ ok: true, text, encoding: 'utf-16be' });
  });

  it('calls binary files binary', () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    expect(decodeTextBytes(png)).toEqual({ ok: false, reason: 'binary' });
    const pdfLike = join(
      utf8('%PDF-1.7\n'),
      new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x00, 0x01, 0x02]),
    );
    expect(decodeTextBytes(pdfLike)).toEqual({ ok: false, reason: 'binary' });
  });

  it('falls back to Windows-1252 for old Windows text', () => {
    // "Café – €5" in Windows-1252: é = 0xE9, en dash = 0x96, € = 0x80.
    const bytes = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x20, 0x96, 0x20, 0x80, 0x35]);
    expect(decodeTextBytes(bytes)).toEqual({
      ok: true,
      text: 'Café – €5',
      encoding: 'windows-1252',
    });
  });

  it('refuses empty and whitespace-only files', () => {
    expect(decodeTextBytes(new Uint8Array())).toEqual({ ok: false, reason: 'empty' });
    expect(decodeTextBytes(utf8('  \n\t\n'))).toEqual({ ok: false, reason: 'empty' });
  });

  it('refuses files over the limits (FA0.4)', () => {
    expect(decodeTextBytes(new Uint8Array(MAX_TEXT_FILE_BYTES + 1).fill(0x61))).toEqual({
      ok: false,
      reason: 'too_large',
    });
    expect(decodeTextBytes(utf8('a'.repeat(MAX_TEXT_FILE_CHARS + 1)))).toEqual({
      ok: false,
      reason: 'too_large',
    });
    expect(decodeTextBytes(utf8('a'.repeat(MAX_TEXT_FILE_CHARS)))).toMatchObject({ ok: true });
  });
});

describe('normalizeText (FA2.2)', () => {
  it('drops the byte order mark and makes line endings \\n', () => {
    expect(normalizeText('\uFEFFone\r\ntwo\rthree\n')).toBe('one\ntwo\nthree\n');
  });

  it('removes control characters but keeps tabs and newlines', () => {
    expect(normalizeText('a\u0000b\u0007c\td\u001Fe\u007F\n')).toBe('abc\tde\n');
  });

  it('strips bidi overrides that can hide text', () => {
    expect(normalizeText('price \u202Eevil\u202C ok \u2066x\u2069')).toBe('price evil ok x');
  });

  it('keeps zero-width characters (FA8.4)', () => {
    expect(normalizeText('a\u200Bb')).toBe('a\u200Bb');
  });

  it('trims trailing spaces and collapses long blank runs', () => {
    expect(normalizeText('one   \ntwo\t\n\n\n\n\n\n\nthree\n\n\n')).toBe('one\ntwo\n\n\n\nthree\n');
  });
});

describe('textOutline (FA5.2)', () => {
  it('lists Markdown headings with their line numbers', () => {
    const text =
      '# Brief\n\nIntro\n## Services\n- Pools\n### Prices\n####### not a heading\n#nospace';
    expect(textOutline(text, 'markdown')).toEqual({
      lines: 8,
      outline: '1: # Brief\n4: ## Services\n6: ### Prices',
    });
  });

  it('shows the first 40 lines of plain text, or Markdown without headings', () => {
    const text = Array.from({ length: 100 }, (_, index) => `row ${index + 1}`).join('\n');
    const plain = textOutline(text, 'text');
    expect(plain.lines).toBe(100);
    expect(plain.outline.split('\n')).toHaveLength(40);
    expect(plain.outline.startsWith('1: row 1\n2: row 2')).toBe(true);
    expect(textOutline(text, 'markdown').outline).toBe(plain.outline);
  });

  it('cuts a giant line', () => {
    const { outline } = textOutline('x'.repeat(200_000), 'json');
    expect(outline.length).toBeLessThan(400);
    expect(outline.endsWith('…')).toBe(true);
  });
});

describe('approxTokens', () => {
  it('counts about four characters a token', () => {
    expect(approxTokens('')).toBe(0);
    expect(approxTokens('abcd')).toBe(1);
    expect(approxTokens('abcde')).toBe(2);
  });
});

const file = (id: string, text = 'hello') => ({
  id,
  name: `${id}.md`,
  mediaType: 'text/markdown',
  text,
});

describe('SubmitMessageRequestSchema with text files (FA3.1)', () => {
  const base = { idempotencyKey: 'k1', clientTimezone: 'UTC' };

  it('takes a message that is only files', () => {
    const parsed = SubmitMessageRequestSchema.safeParse({
      ...base,
      message: { id: 'm1', text: '', textFiles: [file('f1')] },
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses an empty message with nothing attached', () => {
    expect(
      SubmitMessageRequestSchema.safeParse({ ...base, message: { id: 'm1', text: '  ' } }).success,
    ).toBe(false);
  });

  it('refuses a fourth file and too many characters together', () => {
    expect(
      SubmitMessageRequestSchema.safeParse({
        ...base,
        message: {
          id: 'm1',
          text: 'hi',
          textFiles: ['f1', 'f2', 'f3', 'f4'].map((id) => file(id)),
        },
      }).success,
    ).toBe(false);
    const big = 'a'.repeat(160_000);
    expect(
      SubmitMessageRequestSchema.safeParse({
        ...base,
        message: { id: 'm1', text: 'hi', textFiles: [file('f1', big), file('f2', big)] },
      }).success,
    ).toBe(false);
  });
});
