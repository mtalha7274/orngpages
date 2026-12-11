import { createHash } from 'node:crypto';
import type { PackageEncryption, PackageJobDto } from '@repo/shared';
import { PACKAGE_PART_BYTES } from '@repo/shared';
import type { ProjectPackageEntity } from '../database/entities';

/** Where a package's file is kept: the private `sites` bucket, never served (the sites host reads only
 * `sites/<projectId>/<deploymentId>/`). */
export const PACKAGE_BUCKET = 'sites' as const;
export const PACKAGE_CONTENT_TYPE = 'application/octet-stream';

export function packageKey(rowId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(rowId)) throw new Error('packageKey: not an id');
  return `packages/${rowId}/project.orngpages`;
}

export function packagePrefix(rowId: string): string {
  return `packages/${rowId}/`;
}

/** An export is downloadable for a day; an upload not finished within a day is dropped. */
export const PACKAGE_TTL_MS = 24 * 60 * 60 * 1000;
/** Finished rows are kept a week (the dashboard's list), then deleted. */
export const PACKAGE_ROW_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Worker jobs on the `packages` queue. The key travels in the job only while it runs (removed on completion or failure). */
export const PACKAGE_JOBS = {
  export: 'package-export',
  import: 'package-import',
  sweep: 'package-sweep',
} as const;

export interface ExportJobData {
  rowId: string;
  /** Base64 key and the preamble's encryption, when the file holds people's data. */
  key?: string;
  encryption?: PackageEncryption;
}

export interface ImportJobData {
  rowId: string;
  /** Base64 key, when the file is encrypted (checked against the passphrase before the job starts). */
  key?: string;
}

export function toPackageJobDto(row: ProjectPackageEntity): PackageJobDto {
  return {
    id: row.id,
    direction: row.direction,
    status: row.status,
    projectId: row.projectId,
    projectName: row.projectName,
    fileName: row.fileName,
    bytes: row.bytes,
    encrypted: row.encrypted,
    people: row.people,
    receivedParts: row.parts.map((part) => part.n).toSorted((a, b) => a - b),
    partBytes: PACKAGE_PART_BYTES,
    step: row.step,
    done: row.done,
    total: row.total,
    error: row.error,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** An error whose message is meant for the owner (anything else becomes a generic one). */
export class PackageProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageProblem';
  }
}

/** Redis: a one-time export download link, by its token's hash (a key listing never shows a usable link). */
export function packageLinkKey(token: string): string {
  return `packages:link:${createHash('sha256').update(token).digest('hex')}`;
}
