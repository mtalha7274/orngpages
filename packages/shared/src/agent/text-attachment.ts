import { z } from 'zod';

/** Browsers and Node both have it; this package is compiled without the DOM or Node types. */
declare const TextDecoder: new (
  label?: string,
  options?: { fatal?: boolean },
) => { decode(input?: Uint8Array): string };

/**
 * CHAT-ATTACHMENTS-PLAN (FA): text files attached to a chat message. Read in the browser (instant feedback) and again
 * on the server (the source of truth) with the same functions, so they never disagree (FA2.4).
 */

export type TextFileKind = 'text' | 'markdown' | 'csv' | 'json';

/** FA0.1: by extension, because browsers often report `.md` as an empty or wrong MIME type. */
const KIND_BY_EXTENSION: Record<string, TextFileKind> = {
  txt: 'text',
  md: 'markdown',
  markdown: 'markdown',
  csv: 'csv',
  json: 'json',
};

export const TEXT_FILE_MEDIA_TYPE: Record<TextFileKind, string> = {
  text: 'text/plain',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
};

/** The "Files" picker (FA1.1): extensions and MIME types. */
export const TEXT_FILE_ACCEPT =
  '.txt,.md,.markdown,.csv,.json,text/plain,text/markdown,text/csv,application/json';
/** The "Photos" picker (FA1.1). */
export const IMAGE_FILE_ACCEPT = 'image/png,image/jpeg,image/webp';

/** FA0.4 limits. */
export const MAX_IMAGE_ATTACHMENTS = 4;
export const MAX_TEXT_ATTACHMENTS = 3;
export const MAX_TEXT_FILE_BYTES = 1_000_000;
export const MAX_TEXT_FILE_CHARS = 200_000;
export const MAX_TEXT_FILES_CHARS = 300_000;
/** FA0.3: a paste longer than a message may be becomes a "Pasted text" file. */
export const PASTE_TO_FILE_CHARS = 4_000;
/** FA5.1: the message's files go to the model in full while together they fit this (rough tokens: chars / 4). */
export const INLINE_TEXT_FILES_MAX_TOKENS = 6_000;
/** FA5.2: the most `read_attachment` returns in one call. */
export const READ_ATTACHMENT_MAX_LINES = 400;
export const READ_ATTACHMENT_MAX_CHARS = 32_000;

export function textFileKind(name: string): TextFileKind | null {
  const extension = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase();
  return (extension && KIND_BY_EXTENSION[extension]) || null;
}

/** Rough token count, as the context budget counts them. */
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export type DecodedText =
  | {
      ok: true;
      text: string;
      encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';
    }
  | { ok: false; reason: 'binary' | 'empty' | 'too_large' };

const SNIFF_BYTES = 8_192;

function decodeWith(encoding: string, bytes: Uint8Array, fatal: boolean): string | null {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/** UTF-16 without a byte order mark: NUL bytes fall on one side of most character pairs (ASCII text). */
function utf16WithoutBom(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const length = Math.min(bytes.length - (bytes.length % 2), SNIFF_BYTES);
  if (length < 4) return null;
  let evenNul = 0;
  let oddNul = 0;
  for (let index = 0; index < length; index += 2) {
    if (bytes[index] === 0) evenNul += 1;
    if (bytes[index + 1] === 0) oddNul += 1;
  }
  const pairs = length / 2;
  if (oddNul > pairs * 0.4 && evenNul < pairs * 0.05) return 'utf-16le';
  if (evenNul > pairs * 0.4 && oddNul < pairs * 0.05) return 'utf-16be';
  return null;
}

function looksBinary(bytes: Uint8Array): boolean {
  const length = Math.min(bytes.length, SNIFF_BYTES);
  let control = 0;
  for (let index = 0; index < length; index += 1) {
    const byte = bytes[index]!;
    if (byte === 0) return true;
    // C0 controls other than tab, newline, carriage return, form feed and escape.
    if (byte < 0x20 && byte !== 9 && byte !== 10 && byte !== 13 && byte !== 12 && byte !== 27) {
      control += 1;
    }
  }
  return length > 0 && control / length > 0.02;
}

/**
 * FA2.1: BOM first, then strict UTF-8, then UTF-16 without a BOM, then binary detection, then Windows-1252 as a
 * last resort for old Windows text files.
 */
export function decodeTextBytes(bytes: Uint8Array): DecodedText {
  if (bytes.length > MAX_TEXT_FILE_BYTES) return { ok: false, reason: 'too_large' };
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const text = decodeWith('utf-8', bytes.subarray(3), false);
    return text === null ? { ok: false, reason: 'binary' } : finish(text, 'utf-8');
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    const text = decodeWith('utf-16le', bytes.subarray(2), false);
    return text === null ? { ok: false, reason: 'binary' } : finish(text, 'utf-16le');
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const text = decodeWith('utf-16be', bytes.subarray(2), false);
    return text === null ? { ok: false, reason: 'binary' } : finish(text, 'utf-16be');
  }
  const utf8 = decodeWith('utf-8', bytes, true);
  if (utf8 !== null && !utf8.includes('\u0000')) return finish(utf8, 'utf-8');
  const utf16 = utf16WithoutBom(bytes);
  if (utf16) {
    const text = decodeWith(utf16, bytes, false);
    if (text !== null) return finish(text, utf16);
  }
  if (looksBinary(bytes)) return { ok: false, reason: 'binary' };
  const legacy = decodeWith('windows-1252', bytes, false);
  return legacy === null
    ? { ok: false, reason: 'binary' }
    : finish(windows1252Fix(legacy), 'windows-1252');
}

/** Windows-1252's characters at 0x80 to 0x9F (index 0 is 0x80); `null` where the byte has none. */
const WINDOWS_1252_HIGH: (string | null)[] = [
  '\u20AC',
  null,
  '\u201A',
  '\u0192',
  '\u201E',
  '\u2026',
  '\u2020',
  '\u2021',
  '\u02C6',
  '\u2030',
  '\u0160',
  '\u2039',
  '\u0152',
  null,
  '\u017D',
  null,
  null,
  '\u2018',
  '\u2019',
  '\u201C',
  '\u201D',
  '\u2022',
  '\u2013',
  '\u2014',
  '\u02DC',
  '\u2122',
  '\u0161',
  '\u203A',
  '\u0153',
  null,
  '\u017E',
  '\u0178',
];

/** Node's decoder reads `windows-1252` as Latin-1 (browsers don't), leaving 0x80 to 0x9F as C1 controls. */
function windows1252Fix(text: string): string {
  return text.replaceAll(
    /[\u0080-\u009F]/g,
    (char) => WINDOWS_1252_HIGH[char.charCodeAt(0) - 0x80] ?? char,
  );
}

function finish(
  raw: string,
  encoding: Extract<DecodedText, { ok: true }>['encoding'],
): DecodedText {
  const text = normalizeText(raw);
  if (text.trim().length === 0) return { ok: false, reason: 'empty' };
  if (text.length > MAX_TEXT_FILE_CHARS) return { ok: false, reason: 'too_large' };
  return { ok: true, text, encoding };
}

/**
 * FA2.2: a BOM dropped, line endings as `\n`, control characters other than tab and newline removed, bidi overrides
 * (which can hide text) removed, trailing spaces trimmed, at most 3 blank lines in a row.
 */
export function normalizeText(raw: string): string {
  return (
    raw
      .replace(/^\uFEFF/, '')
      .replaceAll(/\r\n?/g, '\n')
      // oxlint-disable-next-line no-control-regex -- removing control characters is the point
      .replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replaceAll(/[\u202A-\u202E\u2066-\u2069]/g, '')
      .replaceAll(/[ \t]+$/gm, '')
      .replaceAll(/\n{5,}/g, '\n\n\n\n')
      .replace(/\n+$/, '\n')
  );
}

/** FA5.2: what a larger file shows the agent: Markdown headings with their line numbers, or its first lines. */
export function textOutline(text: string, kind: TextFileKind): { lines: number; outline: string } {
  const lines = text.split('\n');
  if (kind === 'markdown') {
    const headings = lines
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => /^#{1,4}\s+\S/.test(line))
      .slice(0, 80)
      .map(({ line, number }) => `${number}: ${line.slice(0, 160)}`);
    if (headings.length > 0) {
      return { lines: lines.length, outline: headings.join('\n') };
    }
  }
  const head = lines
    .slice(0, 40)
    .map((line, index) => `${index + 1}: ${line.length > 300 ? `${line.slice(0, 300)}…` : line}`)
    .join('\n');
  return { lines: lines.length, outline: head.length > 4_000 ? `${head.slice(0, 4_000)}…` : head };
}

/** FA3.1: a text file as the browser sends it with a message. */
export const TextFileUploadSchema = z.object({
  /** Client-generated, stable for the message (e.g. `f1`). */
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(1).max(200),
  mediaType: z.string().min(1).max(100),
  text: z.string().min(1).max(MAX_TEXT_FILE_CHARS),
});
export type TextFileUpload = z.infer<typeof TextFileUploadSchema>;

/** FA4: what the message's metadata and the chat UI carry about a file (no text: it's fetched when opened). */
export const TextFileMetaSchema = z.object({
  id: z.string(),
  name: z.string(),
  mediaType: z.string(),
  chars: z.number().int(),
  lines: z.number().int(),
  /** FA5.2: true when it went to the agent as an outline (a long file), not in full. */
  outlined: z.boolean().default(false),
});
export type TextFileMeta = z.infer<typeof TextFileMetaSchema>;

/** `GET /projects/:projectId/sessions/:sessionId/messages/:messageId/files/:fileId` (FA4.2). */
export interface TextFileDto extends TextFileMeta {
  text: string;
}
