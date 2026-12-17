import {
  approxTokens,
  decodeTextBytes,
  INLINE_TEXT_FILES_MAX_TOKENS,
  MAX_TEXT_FILE_CHARS,
  normalizeText,
  TEXT_FILE_MEDIA_TYPE,
  type TextFileMeta,
  type TextFileUpload,
  textFileKind,
} from '@repo/shared/agent';
import { scrubSecrets } from '@repo/shared/app';

/**
 * CHAT-ATTACHMENTS-PLAN FA1, FA2: text files in the composer. Read in the browser with the shared decoder (the server
 * reads them again with the same one), shown as chips, and sent with the message as `textFiles`.
 */

export type TextFileError =
  | 'Not a text file'
  | 'Too long: over 200,000 characters'
  | 'Empty file'
  | 'Up to 3 files per message'
  | 'Too long with the other files';

export interface PendingTextFile {
  localId: string;
  name: string;
  /** Bytes on disk (or of the pasted text), for the chip's size. */
  size: number;
  status: 'reading' | 'ready' | 'error';
  text: string;
  /** Why it can't be sent: the browser's own check, or the server's word (YOUR-AI-PLAN's message files). */
  error: TextFileError | (string & {}) | null;
  /** FA8.2: the text looks like it holds a secret key. Sending still works; the chip says so. */
  secret: boolean;
}

/** MIME types a browser reports for text files; anything else needs a known extension (FA0.1). */
const TEXT_MIME_TYPES = new Set(Object.values(TEXT_FILE_MEDIA_TYPE));

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/');
}

/** A file meant as text: a known extension, or a text MIME type (a name without an extension). */
export function looksLikeTextFile(file: File): boolean {
  return textFileKind(file.name) !== null || TEXT_MIME_TYPES.has(file.type);
}

/** The media type the server expects, by extension first (browsers often get `.md` wrong). */
export function textFileMediaType(name: string): string {
  return TEXT_FILE_MEDIA_TYPE[textFileKind(name) ?? 'text'];
}

async function readBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(new Uint8Array(reader.result as ArrayBuffer)));
    reader.addEventListener('error', () => reject(reader.error ?? new Error('read failed')));
    reader.readAsArrayBuffer(file);
  });
}

/** FA2.1 to FA2.3: the file's text, or why it can't be attached. */
export async function readTextFile(
  file: File,
): Promise<{ ok: true; text: string } | { ok: false; error: TextFileError }> {
  if (!looksLikeTextFile(file)) {
    return { ok: false, error: 'Not a text file' };
  }
  let bytes: Uint8Array;
  try {
    bytes = await readBytes(file);
  } catch {
    return { ok: false, error: 'Not a text file' };
  }
  const decoded = decodeTextBytes(bytes);
  if (decoded.ok) {
    return { ok: true, text: decoded.text };
  }
  if (decoded.reason === 'empty') return { ok: false, error: 'Empty file' };
  if (decoded.reason === 'too_large') {
    return { ok: false, error: 'Too long: over 200,000 characters' };
  }
  return { ok: false, error: 'Not a text file' };
}

/** FA0.3: a long paste as a file's text (normalised like a read file), or null when it's only whitespace. */
export function pastedText(raw: string): string | null {
  const text = normalizeText(raw);
  if (text.trim().length === 0) return null;
  return text.length > MAX_TEXT_FILE_CHARS ? text.slice(0, MAX_TEXT_FILE_CHARS) : text;
}

/** "Pasted text.txt", then "Pasted text 2.txt" when the message already has one. */
export function pastedTextName(taken: string[]): string {
  const names = new Set(taken);
  if (!names.has('Pasted text.txt')) return 'Pasted text.txt';
  let index = 2;
  while (names.has(`Pasted text ${index}.txt`)) index += 1;
  return `Pasted text ${index}.txt`;
}

/**
 * FA8.2: the shared scrub patterns (Stripe, OpenAI-style, GitHub, AWS, Slack keys), plus a few shapes worth a warning
 * that the scrub leaves alone: publishable live keys, private key blocks, and a long token after "key", "secret" or
 * "token".
 */
const EXTRA_SECRET_PATTERNS: RegExp[] = [
  /\bpk_live_[A-Za-z0-9]{10,}/,
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
  /\b(?:api[_-]?key|secret|token|password)\b["']?\s*[:=]\s*["']?(?:[A-Fa-f0-9]{32,}|[A-Za-z0-9+/_-]{32,}={0,2})/i,
];

export function looksLikeSecret(text: string): boolean {
  return scrubSecrets(text).found || EXTRA_SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

/** "12 KB", "1.4 MB"; anything under a kilobyte shows as "1 KB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** `brief-for-the-new-gallery.md` → `brief-for-th…ery.md`: the start and the extension stay readable. */
export function middleTruncate(name: string, max = 26): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : '';
  const stem = extension ? name.slice(0, dot) : name;
  const room = max - extension.length - 1;
  const head = Math.ceil(room * 0.6);
  const tail = room - head;
  return `${stem.slice(0, head)}…${tail > 0 ? stem.slice(-tail) : ''}${extension}`;
}

/** FA0.2 / FA7.2: the files go to the AI in full only while together they fit the budget. */
export function filesAreLong(texts: string[]): boolean {
  return approxTokens(texts.join('')) > INLINE_TEXT_FILES_MAX_TOKENS;
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The ready files as the submit request carries them (`f1`, `f2`…). */
export function toUploads(files: PendingTextFile[]): TextFileUpload[] {
  return files
    .filter((file) => file.status === 'ready')
    .map((file, index) => ({
      id: `f${index + 1}`,
      name: file.name,
      mediaType: textFileMediaType(file.name),
      text: file.text,
    }));
}

/** What the optimistic bubble shows before the server has stored the message. */
export function toMeta(uploads: TextFileUpload[]): TextFileMeta[] {
  const long = filesAreLong(uploads.map((file) => file.text));
  return uploads.map((file) => ({
    id: file.id,
    name: file.name,
    mediaType: file.mediaType,
    chars: file.text.length,
    lines: file.text.split('\n').length,
    outlined: long,
  }));
}

// ── FA1.6: the draft's files survive a reload (session storage; images don't) ──────────────────────────────────

const DRAFT_FILES_PREFIX = 'orngpages-chat-draft-files:';

interface StoredDraftFile {
  name: string;
  size: number;
  text: string;
}

export function readDraftFiles(key: string): PendingTextFile[] {
  try {
    const stored = sessionStorage.getItem(`${DRAFT_FILES_PREFIX}${key}`);
    if (!stored) return [];
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is StoredDraftFile =>
          typeof entry === 'object' &&
          entry !== null &&
          typeof (entry as StoredDraftFile).name === 'string' &&
          typeof (entry as StoredDraftFile).text === 'string' &&
          typeof (entry as StoredDraftFile).size === 'number',
      )
      .slice(0, 3)
      .map((entry) => ({
        localId: crypto.randomUUID(),
        name: entry.name,
        size: entry.size,
        status: 'ready' as const,
        text: entry.text,
        error: null,
        secret: looksLikeSecret(entry.text),
      }));
  } catch {
    return [];
  }
}

export function writeDraftFiles(key: string, files: PendingTextFile[]): void {
  try {
    const ready = files
      .filter((file) => file.status === 'ready')
      .map(({ name, size, text }) => ({ name, size, text }) satisfies StoredDraftFile);
    if (ready.length > 0) {
      sessionStorage.setItem(`${DRAFT_FILES_PREFIX}${key}`, JSON.stringify(ready));
    } else {
      sessionStorage.removeItem(`${DRAFT_FILES_PREFIX}${key}`);
    }
  } catch {
    // Storage unavailable or full: the files just won't survive a reload.
  }
}
