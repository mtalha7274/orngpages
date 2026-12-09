import {
  approxTokens,
  INLINE_TEXT_FILES_MAX_TOKENS,
  MAX_TEXT_ATTACHMENTS,
  MAX_TEXT_FILE_CHARS,
  MAX_TEXT_FILES_CHARS,
  normalizeText,
  TEXT_FILE_MEDIA_TYPE,
  type TextFileKind,
  type TextFileMeta,
  type TextFileUpload,
  textFileKind,
} from '@repo/shared/agent';
import { BadRequestException } from '@nestjs/common';

/** One file as kept in `agent_messages.textFiles` (FA4.1). */
export interface StoredTextFileRow extends TextFileMeta {
  kind: TextFileKind;
  text: string;
}

/** A NUL, or half of a UTF-16 surrogate pair on its own: not text a browser's reader produces (FA3.3). */
// oxlint-disable-next-line no-control-regex -- finding NUL is the point
const NOT_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function refuse(message: string): never {
  throw new BadRequestException({ code: 'TEXT_FILE_INVALID', message });
}

const count = (value: number) => value.toLocaleString('en-US');

/**
 * FA3.3: the server reads the files again, with the same shared module the browser used: an allowed extension, no
 * NUL or broken characters, the text normalised, and the FA0.4 limits on what is kept. FA5.1: `outlined` is true
 * for every file when together they are over the inline budget.
 */
export function prepareTextFiles(uploads: readonly TextFileUpload[]): StoredTextFileRow[] {
  if (uploads.length > MAX_TEXT_ATTACHMENTS) {
    refuse(`Up to ${MAX_TEXT_ATTACHMENTS} files per message.`);
  }
  const ids = new Set<string>();
  const files = uploads.map((upload): StoredTextFileRow => {
    if (ids.has(upload.id)) {
      refuse('Each file needs its own id.');
    }
    ids.add(upload.id);
    const name = normalizeText(upload.name).replaceAll('\n', ' ').trim();
    const kind = textFileKind(name);
    if (!kind) {
      refuse(`${name || 'That file'} isn't a file the chat takes: use .txt, .md, .csv or .json.`);
    }
    if (NOT_TEXT.test(upload.text)) {
      refuse(`${name} isn't a text file.`);
    }
    const text = normalizeText(upload.text);
    if (text.trim().length === 0) {
      refuse(`${name} is empty.`);
    }
    if (text.length > MAX_TEXT_FILE_CHARS) {
      refuse(`${name} is too long: over ${count(MAX_TEXT_FILE_CHARS)} characters.`);
    }
    return {
      id: upload.id,
      name,
      mediaType: TEXT_FILE_MEDIA_TYPE[kind],
      kind,
      chars: text.length,
      lines: text.split('\n').length,
      outlined: false,
      text,
    };
  });
  const chars = files.reduce((sum, file) => sum + file.chars, 0);
  if (chars > MAX_TEXT_FILES_CHARS) {
    refuse(`These files are too long together: ${count(MAX_TEXT_FILES_CHARS)} characters at most.`);
  }
  const outlined =
    files.reduce((sum, file) => sum + approxTokens(file.text), 0) > INLINE_TEXT_FILES_MAX_TOKENS;
  for (const file of files) file.outlined = outlined;
  return files;
}

/**
 * File ids are chosen by the browser per message (`f1`, `f2`, …), so a later message reuses them. The agent and
 * `read_attachment` name a file by its id within the chat, so a reused id moves on to the next free `f<n>`.
 */
export function uniqueInChat(
  files: readonly StoredTextFileRow[],
  taken: ReadonlySet<string>,
): StoredTextFileRow[] {
  const used = new Set([...taken, ...files.map((file) => file.id)]);
  let next = 1;
  return files.map((file) => {
    if (!taken.has(file.id)) {
      return file;
    }
    while (used.has(`f${next}`)) next += 1;
    const id = `f${next}`;
    used.add(id);
    return { ...file, id };
  });
}

/** What the chat UI and the message's metadata carry: everything but the text. */
export function toMeta(file: StoredTextFileRow): TextFileMeta {
  return {
    id: file.id,
    name: file.name,
    mediaType: file.mediaType,
    chars: file.chars,
    lines: file.lines,
    outlined: file.outlined,
  };
}
