/* eslint-disable no-await-in-loop -- streams, parts and rows are handled one at a time on purpose: memory stays bounded
   whatever the project's size, and the order is the file's order. */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { open } from 'node:fs/promises';
import {
  PACKAGE_MAGIC,
  type PackageEncryption,
  type PackagePreamble,
  readPackagePreamble,
} from '@repo/shared';

/**
 * SELF-HOSTED-TO-HOSTED OS6.1, OS6.17: the `.orngpages` file around the zip. The plain preamble first (counts and
 * sizes only), then the zip, as it is or encrypted.
 *
 * Encryption: AES-256-GCM over fixed-size chunks (`chunkBytes` of plain text each, the last one shorter). Each chunk is
 * `iv (12) | ciphertext | tag (16)`, its additional data its index and whether it's the last, so chunks can't be
 * dropped, reordered or cut off at the end without the decryption failing. The key is scrypt of the passphrase, which
 * is shown once and kept nowhere: we can't open the file either.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const CHECK_TEXT = 'orngpages-package-check-v1';
/** Crockford's base32: no I, L, O or U, so a passphrase read aloud or retyped doesn't get mixed up. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const ENCRYPTION_DEFAULTS = {
  n: 32_768,
  r: 8,
  p: 1,
  chunkBytes: 1024 * 1024,
} as const;

/** 130 random bits as 26 characters, in groups of four: `7KQM-2XRP-…`. */
export function newPassphrase(): string {
  const bytes = randomBytes(17);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 26) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return out.match(/.{1,4}/g)!.join('-');
}

/** What the owner typed, as `newPassphrase` made it: capitals, no spaces or dashes, look-alikes read as Crockford's. */
export function normalizePassphrase(input: string): string {
  return input.toUpperCase().replaceAll(/[\s-]/g, '').replaceAll('O', '0').replaceAll(/[IL]/g, '1');
}

function scryptAsync(
  secret: string,
  salt: Buffer,
  n: number,
  r: number,
  p: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      secret,
      salt,
      KEY_BYTES,
      { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

function checkOf(key: Buffer): string {
  return createHmac('sha256', key).update(CHECK_TEXT).digest('base64');
}

/** A new key and the preamble's `encryption` for it. */
export async function newEncryption(
  passphrase: string,
): Promise<{ key: Buffer; encryption: PackageEncryption }> {
  const salt = randomBytes(16);
  const { n, r, p, chunkBytes } = ENCRYPTION_DEFAULTS;
  const key = await scryptAsync(normalizePassphrase(passphrase), salt, n, r, p);
  return {
    key,
    encryption: {
      cipher: 'aes-256-gcm',
      kdf: 'scrypt',
      n,
      r,
      p,
      salt: salt.toString('base64'),
      check: checkOf(key),
      chunkBytes,
    },
  };
}

/** The key for an encrypted file, or null when the passphrase is wrong. */
export async function keyFor(
  encryption: PackageEncryption,
  passphrase: string,
): Promise<Buffer | null> {
  const key = await scryptAsync(
    normalizePassphrase(passphrase),
    Buffer.from(encryption.salt, 'base64'),
    encryption.n,
    encryption.r,
    encryption.p,
  );
  const expected = Buffer.from(encryption.check, 'base64');
  const actual = Buffer.from(checkOf(key), 'base64');
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? key : null;
}

function chunkAad(index: number, last: boolean): Buffer {
  const aad = Buffer.alloc(9);
  aad.writeBigUInt64BE(BigInt(index));
  aad[8] = last ? 1 : 0;
  return aad;
}

/** The preamble as it starts the file: magic, 4-byte length, JSON. */
export function preambleBytes(preamble: PackagePreamble): Buffer {
  const json = Buffer.from(JSON.stringify(preamble), 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  return Buffer.concat([Buffer.from(PACKAGE_MAGIC, 'utf8'), length, json]);
}

/**
 * Writes the package file at `outPath`: the preamble, then the zip at `zipPath`, encrypted with `key` when the
 * preamble says so. Returns the file's size.
 */
export async function writePackageFile(
  outPath: string,
  preamble: PackagePreamble,
  zipPath: string,
  key: Buffer | null,
): Promise<number> {
  if (Boolean(preamble.encryption) !== Boolean(key)) {
    throw new Error('writePackageFile: the key and the preamble disagree');
  }
  const out = await open(outPath, 'w');
  const input = await open(zipPath, 'r');
  try {
    let written = 0;
    const head = preambleBytes(preamble);
    await out.write(head);
    written += head.length;
    const { size } = await input.stat();
    const chunkBytes = preamble.encryption?.chunkBytes ?? 4 * 1024 * 1024;
    const buffer = Buffer.alloc(chunkBytes);
    const chunks = Math.max(1, Math.ceil(size / chunkBytes));
    for (let index = 0; index < chunks; index += 1) {
      const { bytesRead } = await input.read(buffer, 0, chunkBytes, index * chunkBytes);
      const plain = buffer.subarray(0, bytesRead);
      if (key) {
        const iv = randomBytes(IV_BYTES);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(chunkAad(index, index === chunks - 1));
        const sealed = Buffer.concat([
          iv,
          cipher.update(plain),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
        await out.write(sealed);
        written += sealed.length;
      } else {
        await out.write(plain);
        written += plain.length;
      }
    }
    return written;
  } finally {
    await input.close();
    await out.close();
  }
}

export class PackageFileError extends Error {
  constructor(
    readonly code: 'NOT_A_PACKAGE' | 'UNREADABLE' | 'WRONG_PASSPHRASE' | 'DAMAGED',
    message: string,
  ) {
    super(message);
  }
}

/** The preamble of the package file at `path`. */
export async function readPackageFilePreamble(
  path: string,
): Promise<{ preamble: PackagePreamble; payloadOffset: number }> {
  const file = await open(path, 'r');
  try {
    const head = Buffer.alloc(64 * 1024 + 32);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    const result = readPackagePreamble(head.subarray(0, bytesRead));
    if (!result.ok) {
      throw new PackageFileError(
        result.reason === 'not-a-package' ? 'NOT_A_PACKAGE' : 'UNREADABLE',
        result.reason,
      );
    }
    return { preamble: result.preamble, payloadOffset: result.payloadOffset };
  } finally {
    await file.close();
  }
}

/**
 * The zip out of the package file at `path`, written to `zipPath`: copied, or decrypted with `key`. A chunk that fails
 * its tag (a changed byte, a wrong key, a cut-off file) stops it.
 */
export async function extractPayload(
  path: string,
  payloadOffset: number,
  encryption: PackageEncryption | null,
  key: Buffer | null,
  zipPath: string,
): Promise<number> {
  if (encryption && !key) {
    throw new PackageFileError('WRONG_PASSPHRASE', 'This file needs its passphrase.');
  }
  const input = await open(path, 'r');
  const out = await open(zipPath, 'w');
  try {
    const { size } = await input.stat();
    const payload = size - payloadOffset;
    if (payload < 0) {
      throw new PackageFileError('DAMAGED', 'The file is cut short.');
    }
    if (!encryption) {
      const buffer = Buffer.alloc(4 * 1024 * 1024);
      for (let at = 0; at < payload;) {
        const { bytesRead } = await input.read(
          buffer,
          0,
          Math.min(buffer.length, payload - at),
          payloadOffset + at,
        );
        if (bytesRead === 0) break;
        await out.write(buffer.subarray(0, bytesRead));
        at += bytesRead;
      }
      return payload;
    }
    const sealedBytes = IV_BYTES + encryption.chunkBytes + TAG_BYTES;
    const chunks = Math.max(1, Math.ceil(payload / sealedBytes));
    const last = payload - (chunks - 1) * sealedBytes;
    if (last < IV_BYTES + TAG_BYTES) {
      throw new PackageFileError('DAMAGED', 'The file is cut short.');
    }
    const buffer = Buffer.alloc(sealedBytes);
    let written = 0;
    for (let index = 0; index < chunks; index += 1) {
      const length = index === chunks - 1 ? last : sealedBytes;
      const { bytesRead } = await input.read(
        buffer,
        0,
        length,
        payloadOffset + index * sealedBytes,
      );
      if (bytesRead !== length) {
        throw new PackageFileError('DAMAGED', 'The file is cut short.');
      }
      const sealed = buffer.subarray(0, length);
      const decipher = createDecipheriv('aes-256-gcm', key!, sealed.subarray(0, IV_BYTES));
      decipher.setAAD(chunkAad(index, index === chunks - 1));
      decipher.setAuthTag(sealed.subarray(length - TAG_BYTES));
      let plain: Buffer;
      try {
        plain = Buffer.concat([
          decipher.update(sealed.subarray(IV_BYTES, length - TAG_BYTES)),
          decipher.final(),
        ]);
      } catch {
        throw new PackageFileError(
          'DAMAGED',
          'The file was changed or damaged after it was exported. Export it again.',
        );
      }
      await out.write(plain);
      written += plain.length;
    }
    return written;
  } finally {
    await out.close();
    await input.close();
  }
}
