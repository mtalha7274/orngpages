import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as yazl from 'yazl';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { entryKind, PackageZipError, PackageZipReader, PackageZipWriter } from './package-zip';

const ASSET = 'assets/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/1600.webp';

describe('package zip', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pkg-zip-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const raw = async (entries: Parameters<typeof zipSync>[0]) => {
    const path = join(dir, `${Math.random()}.zip`);
    await writeFile(path, zipSync(entries));
    return path;
  };

  it('knows every entry a package may hold, and nothing else', () => {
    expect(entryKind('manifest.json')).toBe('json');
    expect(entryKind('data/records.jsonl')).toBe('jsonl');
    expect(entryKind('code/src/pages/index.tsx')).toBe('code');
    expect(entryKind(ASSET)).toBe('asset');
    expect(entryKind('files/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).toBe('visitorFile');
    for (const bad of [
      '../manifest.json',
      'code/../../etc/passwd',
      '/manifest.json',
      'code//x.tsx',
      'code/a\\b.tsx',
      'assets/not-a-uuid/1600.webp',
      'assets/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/evil.svg',
      'data/other.jsonl',
      'secrets.json',
    ]) {
      expect({ name: bad, kind: entryKind(bad) }).toEqual({ name: bad, kind: null });
    }
  });

  it('writes and reads back json, lines, code and lazily streamed images', async () => {
    const path = join(dir, 'ok.zip');
    const writer = new PackageZipWriter(path);
    writer.json('manifest.json', { hello: 'world' });
    writer.text('code/src/App.tsx', 'export default () => null;');
    writer.jsonl('data/records.jsonl', [{ n: 1 }, { n: 2 }]);
    writer.lazy(ASSET, async () => Readable.from([Buffer.from([1, 2, 3])]), 3);
    await writer.finish();

    const reader = await PackageZipReader.open(path);
    try {
      expect(await reader.json('manifest.json', z.object({ hello: z.string() }))).toEqual({
        hello: 'world',
      });
      expect(await reader.text('code/src/App.tsx')).toContain('export default');
      const lines = [];
      for await (const line of reader.lines(
        'data/records.jsonl',
        z.object({ n: z.number() }),
        10,
      )) {
        lines.push(line.n);
      }
      expect(lines).toEqual([1, 2]);
      expect([...(await reader.buffer(ASSET))]).toEqual([1, 2, 3]);
      expect(reader.names('code')).toEqual(['code/src/App.tsx']);
      // Missing lines files are simply empty.
      for await (const _ of reader.lines('data/leads.jsonl', z.unknown(), 10)) {
        throw new Error('unexpected');
      }
    } finally {
      reader.close();
    }
  });

  it('refuses zip slip, unknown entries and SVG images', async () => {
    for (const name of [
      '../evil.json',
      'code/../../x',
      'project.json.exe',
      'assets/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/x.svg',
    ]) {
      // eslint-disable-next-line no-await-in-loop
      const path = await raw({ [name]: strToU8('{}') });
      // eslint-disable-next-line no-await-in-loop
      await expect(PackageZipReader.open(path)).rejects.toBeInstanceOf(PackageZipError);
    }
  });

  it('refuses a symlink', async () => {
    const path = await raw({
      'code/src/link.tsx': [strToU8('/etc/passwd'), { os: 3, attrs: (0o120777 << 16) >>> 0 }],
    });
    await expect(PackageZipReader.open(path)).rejects.toThrow(/link/);
  });

  it('refuses a zip bomb before inflating it', async () => {
    const path = await raw({
      'data/records.jsonl': [new Uint8Array(60 * 1024 * 1024), { level: 9 }],
    });
    await expect(PackageZipReader.open(path)).rejects.toThrow(/zip bomb/);
  });

  it('refuses an entry over its size limit, and a duplicate name', async () => {
    const big = await raw({ 'code/src/big.tsx': [new Uint8Array(300_000).fill(65), { level: 0 }] });
    await expect(PackageZipReader.open(big)).rejects.toThrow(/bigger/);

    const twice = join(dir, 'twice.zip');
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from('{}'), 'manifest.json');
    zip.addBuffer(Buffer.from('{}'), 'manifest.json');
    zip.end();
    await pipeline(zip.outputStream, createWriteStream(twice));
    await expect(PackageZipReader.open(twice)).rejects.toThrow(/twice/);
  });

  it('refuses JSON nested too deeply, and lines that do not fit their schema', async () => {
    const deep = await raw({ 'manifest.json': strToU8('['.repeat(60) + ']'.repeat(60)) });
    const reader = await PackageZipReader.open(deep);
    await expect(reader.json('manifest.json', z.unknown())).rejects.toThrow(/nested/);
    reader.close();

    const bad = await raw({ 'data/users.jsonl': strToU8('{"email":"a@b.co"}\n{"email":5}\n') });
    const lines = await PackageZipReader.open(bad);
    const read = async () => {
      for await (const _ of lines.lines('data/users.jsonl', z.object({ email: z.string() }), 10)) {
        // read on
      }
    };
    await expect(read()).rejects.toThrow(/line 2/);
    lines.close();
  });

  it('refuses a file that is not a zip', async () => {
    const path = join(dir, 'x.zip');
    await writeFile(path, 'not a zip at all');
    await expect(PackageZipReader.open(path)).rejects.toBeInstanceOf(PackageZipError);
  });
});
