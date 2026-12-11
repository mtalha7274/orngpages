import { createWriteStream, type WriteStream } from 'node:fs';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PACKAGE_LIMITS } from '@repo/shared';
import * as yauzl from 'yauzl';
import * as yazl from 'yazl';
import type { z } from 'zod';

/**
 * SELF-HOSTED-TO-HOSTED OS6.1, OS6.23 (S1): the zip inside a package. Writing streams every entry (images straight
 * from storage) into a file; ZIP64 when it's big. Reading treats the file as hostile: only the entries a package may
 * have, by exact name shape; no absolute paths, `..`, backslashes, links or duplicates (zip slip); sizes checked
 * against the limits before reading and again while inflating (a zip that lies about its sizes fails), the unpacked
 * to packed ratio capped (zip bombs), JSON size and depth capped.
 */

const FIXED_MTIME = new Date(Date.UTC(2026, 0, 1));
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SEGMENT = /^[A-Za-z0-9_@.-]+$/;

export class PackageZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageZipError';
  }
}

const refuse = (detail: string): never => {
  throw new PackageZipError(detail);
};

/** Where an entry belongs, from its name; null for a name a package never has. */
export type EntryKind = 'json' | 'jsonl' | 'code' | 'asset' | 'visitorFile';

const ENTRY_SHAPES: { re: RegExp; kind: EntryKind }[] = [
  { re: /^(?:manifest|project|assets|redirects)\.json$/, kind: 'json' },
  { re: /^data\/(?:records|users|files|leads)\.jsonl$/, kind: 'jsonl' },
  { re: new RegExp(`^assets/${UUID}/[\\w-]{1,60}\\.(?:webp|jpg|png)$`), kind: 'asset' },
  { re: new RegExp(`^files/${UUID}$`), kind: 'visitorFile' },
  { re: /^code\/.+$/, kind: 'code' },
];

/** A path inside the zip that can't climb out of its folder: relative, plain segments, no `.` or `..`. */
export function isSafeEntryName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 400 &&
    !name.startsWith('/') &&
    name.split('/').every((part) => SEGMENT.test(part) && part !== '.' && part !== '..')
  );
}

export function entryKind(name: string): EntryKind | null {
  if (!isSafeEntryName(name)) return null;
  return ENTRY_SHAPES.find((shape) => shape.re.test(name))?.kind ?? null;
}

const MAX_BYTES: Record<EntryKind, number> = {
  json: PACKAGE_LIMITS.jsonBytes,
  jsonl: PACKAGE_LIMITS.unpackedBytes,
  code: PACKAGE_LIMITS.codeFileBytes,
  asset: PACKAGE_LIMITS.assetFileBytes,
  visitorFile: PACKAGE_LIMITS.visitorFileBytes,
};

/** S_IFMT of the unix mode in the high bits of the external attributes; S_IFLNK is a symlink. */
function isLink(entry: yauzl.Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function depthOf(value: unknown, limit: number, depth = 0): void {
  if (depth > limit) refuse('A value in the file is nested too deeply.');
  if (Array.isArray(value)) {
    for (const item of value) depthOf(item, limit, depth + 1);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) depthOf(item, limit, depth + 1);
  }
}

/** Parses JSON from the package: size and depth capped; `__proto__` keys never become prototypes (JSON.parse). */
export function parsePackageJson(text: string, what: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return refuse(`${what} isn't valid JSON.`);
  }
  depthOf(value, PACKAGE_LIMITS.jsonDepth);
  return value;
}

async function collect(stream: Readable, cap: number, what: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += (chunk as Buffer).length;
    if (size > cap) {
      stream.destroy();
      refuse(`${what} is bigger than a package allows.`);
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** A package's zip opened for reading, every entry already checked by name, kind and size. */
export class PackageZipReader {
  private constructor(
    private readonly zip: yauzl.ZipFile,
    readonly entries: ReadonlyMap<string, { entry: yauzl.Entry; kind: EntryKind }>,
  ) {}

  static async open(path: string): Promise<PackageZipReader> {
    let zip: yauzl.ZipFile;
    try {
      zip = await yauzl.openPromise(path, {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: true,
        validateEntrySizes: true,
        strictFileNames: true,
      });
    } catch (error) {
      throw new PackageZipError(
        `The project file's contents can't be read (${error instanceof Error ? error.message : 'unknown'}).`,
      );
    }
    try {
      if (zip.entryCount > PACKAGE_LIMITS.entries) refuse('The file holds too many entries.');
      const entries = new Map<string, { entry: yauzl.Entry; kind: EntryKind }>();
      let unpacked = 0;
      for await (const entry of zip.eachEntry()) {
        const name = entry.fileName;
        if (name.endsWith('/')) {
          if (!isSafeEntryName(name.slice(0, -1)))
            refuse(`The file holds an unsafe path (${name}).`);
          continue;
        }
        const kind = entryKind(name);
        if (!kind)
          refuse(`The file holds something a project file never has (${name.slice(0, 120)}).`);
        if (entries.has(name)) refuse(`The file holds ${name} twice.`);
        if (isLink(entry)) refuse(`The file holds a link (${name}); links aren't allowed.`);
        if (entry.isEncrypted()) refuse('The file holds an encrypted entry.');
        if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
          refuse('The file uses a compression this install can’t read.');
        }
        if (entry.uncompressedSize > MAX_BYTES[kind!])
          refuse(`${name} is bigger than a package allows.`);
        if (
          entry.uncompressedSize > 1024 * 1024 &&
          entry.uncompressedSize > PACKAGE_LIMITS.ratio * Math.max(1, entry.compressedSize)
        ) {
          refuse(`${name} unpacks to far more than its size (a zip bomb).`);
        }
        unpacked += entry.uncompressedSize;
        if (unpacked > PACKAGE_LIMITS.unpackedBytes)
          refuse('The file unpacks to more than a package allows.');
        entries.set(name, { entry, kind: kind! });
      }
      return new PackageZipReader(zip, entries);
    } catch (error) {
      zip.close();
      if (error instanceof PackageZipError) throw error;
      throw new PackageZipError(
        `The project file's contents can't be read (${error instanceof Error ? error.message : 'unknown'}).`,
      );
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  names(kind: EntryKind): string[] {
    return [...this.entries].filter(([, value]) => value.kind === kind).map(([name]) => name);
  }

  /** The entry's bytes, inflated with its declared size enforced (yauzl fails a stream that differs). */
  async buffer(name: string): Promise<Buffer> {
    const found = this.entries.get(name);
    if (!found) refuse(`The file has no ${name}.`);
    const stream = await this.zip.openReadStreamPromise(found!.entry);
    return collect(stream, MAX_BYTES[found!.kind], name);
  }

  async text(name: string): Promise<string> {
    const bytes = await this.buffer(name);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return refuse(`${name} isn't text.`);
    }
  }

  /** A JSON entry checked with `schema`; a problem names the entry and the first field that's wrong. */
  async json<T>(name: string, schema: z.ZodType<T>): Promise<T> {
    const value = parsePackageJson(await this.text(name), name);
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      refuse(
        `${name} has a value that doesn't fit (${issue?.path.join('.') || 'top'}: ${issue?.message}).`,
      );
    }
    return parsed.data!;
  }

  /** Each line of a `.jsonl` entry, checked with `schema`; nothing when the entry isn't there. */
  async *lines<T>(name: string, schema: z.ZodType<T>, max: number): AsyncGenerator<T> {
    const found = this.entries.get(name);
    if (!found) return;
    const stream = await this.zip.openReadStreamPromise(found.entry);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pending = '';
    let index = 0;
    const take = (line: string): T | null => {
      if (!line.trim()) return null;
      index += 1;
      if (index > max) refuse(`${name} holds more than a package allows.`);
      const parsed = schema.safeParse(parsePackageJson(line, `${name} line ${index}`));
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        refuse(
          `${name} line ${index} doesn't fit (${issue?.path.join('.') || 'top'}: ${issue?.message}).`,
        );
      }
      return parsed.data!;
    };
    try {
      for await (const chunk of stream) {
        try {
          pending += decoder.decode(chunk as Buffer, { stream: true });
        } catch {
          refuse(`${name} isn't text.`);
        }
        let newline = pending.indexOf('\n');
        while (newline !== -1) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          const value = take(line);
          if (value !== null) yield value;
          newline = pending.indexOf('\n');
        }
        if (pending.length > PACKAGE_LIMITS.lineBytes)
          refuse(`${name} has a line that's too long.`);
      }
      const value = take(pending);
      if (value !== null) yield value;
    } finally {
      stream.destroy();
    }
  }

  close(): void {
    this.zip.close();
  }
}

/** Writes a package's zip to a file, entry by entry. */
export class PackageZipWriter {
  private readonly zip = new yazl.ZipFile();
  private readonly done: Promise<void>;
  private readonly names = new Set<string>();

  constructor(path: string) {
    this.done = pipeline(this.zip.outputStream, createWriteStream(path));
    // Awaited in `finish`; until then a failed image read mustn't be an unhandled rejection (which ends the process).
    this.done.catch(() => undefined);
  }

  private claim(name: string): void {
    if (!entryKind(name)) throw new Error(`PackageZipWriter: ${name} isn't a package entry`);
    if (this.names.has(name)) throw new Error(`PackageZipWriter: ${name} added twice`);
    this.names.add(name);
  }

  text(name: string, content: string): void {
    this.claim(name);
    this.zip.addBuffer(Buffer.from(content, 'utf8'), name, { mtime: FIXED_MTIME, compress: true });
  }

  json(name: string, value: unknown): void {
    this.text(name, JSON.stringify(value));
  }

  /** Binary data read only when the zip gets to it (images from storage), stored as it is. */
  lazy(name: string, open: () => Promise<Readable>, size: number): void {
    this.claim(name);
    this.zip.addReadStreamLazy(
      name,
      { mtime: FIXED_MTIME, compress: false, size },
      (callback: (error: Error | null, stream: NodeJS.ReadableStream) => void) => {
        void (async () => {
          let stream: Readable;
          try {
            stream = await open();
          } catch (error) {
            callback(error instanceof Error ? error : new Error(String(error)), null as never);
            return;
          }
          callback(null, stream);
        })();
      },
    );
  }

  /** A file already on disk (a `.jsonl` written page by page). */
  file(name: string, path: string): void {
    this.claim(name);
    this.zip.addFile(path, name, { mtime: FIXED_MTIME, compress: true });
  }

  /** Text lines, one JSON value each. */
  jsonl(name: string, values: readonly unknown[]): void {
    if (values.length === 0) return;
    this.text(name, `${values.map((value) => JSON.stringify(value)).join('\n')}\n`);
  }

  async finish(): Promise<void> {
    this.zip.end();
    await this.done;
  }
}

/** A `.jsonl` file written one value at a time, so a million records never sit in memory together. */
export class JsonlFile {
  private readonly stream: WriteStream;
  count = 0;

  constructor(readonly path: string) {
    this.stream = createWriteStream(path);
  }

  async write(value: unknown): Promise<void> {
    this.count += 1;
    if (!this.stream.write(`${JSON.stringify(value)}\n`)) await once(this.stream, 'drain');
  }

  async close(): Promise<void> {
    this.stream.end();
    await once(this.stream, 'finish');
  }
}
