import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PACKAGE_FORMAT, type PackagePreamble, readPackagePreamble } from '@repo/shared';
import {
  extractPayload,
  keyFor,
  newEncryption,
  newPassphrase,
  normalizePassphrase,
  PackageFileError,
  readPackageFilePreamble,
  writePackageFile,
} from './package-file';

const preamble = (encryption: PackagePreamble['encryption'] = null): PackagePreamble => ({
  format: PACKAGE_FORMAT,
  packageId: randomUUID(),
  createdAt: new Date().toISOString(),
  counts: {
    codeFiles: 3,
    assets: 1,
    records: 2,
    accounts: 0,
    visitorFiles: 0,
    leads: 1,
    redirects: 0,
  },
  bytes: { assets: 100, visitorFiles: 0 },
  people: Boolean(encryption),
  encryption,
});

describe('package file', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pkg-test-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('passphrases are 26 Crockford characters in groups, and typing them loosely still matches', () => {
    const phrase = newPassphrase();
    expect(phrase).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{1,4}){6}$/);
    expect(phrase.replaceAll('-', '')).toHaveLength(26);
    expect(normalizePassphrase(` ${phrase.toLowerCase().replaceAll('-', ' ')} `)).toBe(
      phrase.replaceAll('-', ''),
    );
    expect(normalizePassphrase('o1-il')).toBe('0111');
  });

  it('round-trips a plain zip, and the preamble reads back from the first bytes', async () => {
    const zip = join(dir, 'in.zip');
    const body = randomBytes(3 * 1024 * 1024 + 17);
    await writeFile(zip, body);
    const head = preamble();
    const size = await writePackageFile(join(dir, 'p.orngpages'), head, zip, null);
    expect((await stat(join(dir, 'p.orngpages'))).size).toBe(size);
    const read = await readPackageFilePreamble(join(dir, 'p.orngpages'));
    expect(read.preamble).toEqual(head);
    const first = (await readFile(join(dir, 'p.orngpages'))).subarray(0, 70_000);
    expect(readPackagePreamble(first)).toMatchObject({
      ok: true,
      payloadOffset: read.payloadOffset,
    });
    await extractPayload(
      join(dir, 'p.orngpages'),
      read.payloadOffset,
      null,
      null,
      join(dir, 'out.zip'),
    );
    expect((await readFile(join(dir, 'out.zip'))).equals(body)).toBe(true);
  });

  it('round-trips an encrypted zip across several chunks; a wrong passphrase is caught by the check', async () => {
    const zip = join(dir, 'in.zip');
    const body = randomBytes(2 * 1024 * 1024 + 5);
    await writeFile(zip, body);
    const phrase = newPassphrase();
    const { key, encryption } = await newEncryption(phrase);
    await writePackageFile(join(dir, 'p.orngpages'), preamble(encryption), zip, key);
    const read = await readPackageFilePreamble(join(dir, 'p.orngpages'));
    expect(await keyFor(read.preamble.encryption!, newPassphrase())).toBeNull();
    const again = await keyFor(read.preamble.encryption!, phrase.toLowerCase());
    expect(again?.equals(key)).toBe(true);
    await extractPayload(
      join(dir, 'p.orngpages'),
      read.payloadOffset,
      read.preamble.encryption,
      again,
      join(dir, 'out.zip'),
    );
    expect((await readFile(join(dir, 'out.zip'))).equals(body)).toBe(true);
    // The plain bytes never appear in the file.
    expect((await readFile(join(dir, 'p.orngpages'))).includes(body.subarray(0, 64))).toBe(false);
  });

  it('an empty payload still round-trips encrypted', async () => {
    await writeFile(join(dir, 'in.zip'), Buffer.alloc(0));
    const { key, encryption } = await newEncryption('x');
    await writePackageFile(
      join(dir, 'p.orngpages'),
      preamble(encryption),
      join(dir, 'in.zip'),
      key,
    );
    const read = await readPackageFilePreamble(join(dir, 'p.orngpages'));
    expect(
      await extractPayload(
        join(dir, 'p.orngpages'),
        read.payloadOffset,
        encryption,
        key,
        join(dir, 'out.zip'),
      ),
    ).toBe(0);
  });

  it('a changed byte, or the last chunk cut off, fails instead of importing half a file', async () => {
    const zip = join(dir, 'in.zip');
    await writeFile(zip, randomBytes(2 * 1024 * 1024 + 100));
    const { key, encryption } = await newEncryption('secret');
    const path = join(dir, 'p.orngpages');
    await writePackageFile(path, preamble(encryption), zip, key);
    const read = await readPackageFilePreamble(path);

    const bytes = await readFile(path);
    bytes[read.payloadOffset + 40]! ^= 1;
    await writeFile(join(dir, 'changed.orngpages'), bytes);
    await expect(
      extractPayload(
        join(dir, 'changed.orngpages'),
        read.payloadOffset,
        encryption,
        key,
        join(dir, 'a.zip'),
      ),
    ).rejects.toBeInstanceOf(PackageFileError);

    // Exactly the last chunk gone: the one before it wasn't sealed as the last.
    const sealed = 12 + encryption.chunkBytes + 16;
    await truncate(path, read.payloadOffset + 2 * sealed);
    await expect(
      extractPayload(path, read.payloadOffset, encryption, key, join(dir, 'b.zip')),
    ).rejects.toThrow(/changed or damaged/);
  });

  it('refuses files that are not packages, and files from a newer version', () => {
    expect(readPackagePreamble(new TextEncoder().encode('PK\u0003\u0004 a plain zip'))).toEqual({
      ok: false,
      reason: 'not-a-package',
    });
    const newer = Buffer.from(JSON.stringify({ ...preamble(), format: PACKAGE_FORMAT + 1 }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(newer.length);
    expect(readPackagePreamble(Buffer.concat([Buffer.from('ORNGPAGES\n'), length, newer]))).toEqual(
      {
        ok: false,
        reason: 'newer',
      },
    );
  });
});
