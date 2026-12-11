import {
  type AppAuth,
  AppAuthSchema,
  type AppSchema,
  AppSchemaSchema,
  checkRecordInput,
  slugField,
} from '@repo/shared/app';
import type { PackageRecord, PackageUser } from '@repo/shared';
import { fromPackageLinks, mapStrings, remapIdsIn } from './package-links';

/**
 * SELF-HOSTED-TO-HOSTED OS6.5 (S3): turning a package's data into rows of the new project. Everything here is pure, so
 * it's tested without a database. A value that doesn't fit its field is left out (and counted), never stored: a
 * package from a laxer or older install still moves, and nothing typed wrong gets in.
 */

/** What links and ids become in the new project. */
export interface ArrivalIds {
  /** Old asset id → new. */
  assets: ReadonlyMap<string, string>;
  /** Every old id (records, visitor accounts, files, images) → new. */
  all: ReadonlyMap<string, string>;
  assetsBaseUrl: string;
  projectId: string;
}

/** Any JSON value with its image links and ids made the new project's. `missing` collects linked images not moved. */
export function arrive(value: unknown, ids: ArrivalIds, missing?: Set<string>): unknown {
  return mapStrings(value, (text) =>
    remapIdsIn(
      fromPackageLinks(text, ids.assets, ids.assetsBaseUrl, ids.projectId, missing),
      ids.all,
    ),
  );
}

export function parseJsonFile<T>(
  text: string | undefined,
  schema: { safeParse(v: unknown): { success: boolean; data?: T } },
): T | null {
  if (!text) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? (parsed.data as T) : null;
  } catch {
    return null;
  }
}

export function appSchemaOf(files: ReadonlyMap<string, string>): AppSchema | null {
  return parseJsonFile<AppSchema>(files.get('app/schema.json'), AppSchemaSchema);
}

export function appAuthOf(files: ReadonlyMap<string, string>): AppAuth | null {
  return parseJsonFile<AppAuth>(files.get('app/auth.json'), AppAuthSchema);
}

export interface PreparedRecord {
  id: string;
  collection: string;
  data: Record<string, unknown>;
  createdBy: string | null;
  slug: string | null;
  position: number;
  stock: number | null;
  sample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecordOutcome {
  /** Null: the record's collection isn't in the site's schema (left out). */
  record: PreparedRecord | null;
  /** Fields whose values didn't fit (left out), and relations to records that didn't move (emptied). */
  dropped: number;
}

/**
 * One record for the new project: ids and links remapped, values checked against the field types (`partial`: a
 * required field missing in an old record doesn't stop the move), relations only to records that moved, the visitor
 * who made it only if their account moved, a slug that's free in its collection.
 */
export function prepareRecord(
  input: PackageRecord,
  schema: AppSchema | null,
  ids: ArrivalIds,
  movedRecords: ReadonlySet<string>,
  takenSlugs: Map<string, Set<string>>,
): RecordOutcome {
  const collection = schema?.collections[input.collection];
  const newId = ids.all.get(input.id.toLowerCase());
  if (!collection || !newId) return { record: null, dropped: 0 };
  const data = arrive(input.data, ids) as Record<string, unknown>;
  // Fields the schema no longer has are left out (counted), not refused.
  let dropped = 0;
  const known: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(data)) {
    if (collection.fields[name]) known[name] = value;
    else dropped += 1;
  }
  const { values, problems } = checkRecordInput(collection, known, {
    partial: true,
    assetsBaseUrl: ids.assetsBaseUrl,
  });
  dropped += problems.length;
  const clean: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values.data)) {
    const field = collection.fields[name];
    if (field?.type === 'relation') {
      if (Array.isArray(value)) {
        const kept = (value as string[]).filter((id) => movedRecords.has(id.toLowerCase()));
        dropped += value.length - kept.length;
        clean[name] = kept;
      } else if (typeof value === 'string' && !movedRecords.has(value.toLowerCase())) {
        dropped += 1;
        clean[name] = null;
      } else {
        clean[name] = value;
      }
      continue;
    }
    clean[name] = value;
  }
  let slug: string | null = null;
  const slugEntry = slugField(collection);
  if (slugEntry && typeof clean[slugEntry[0]] === 'string' && clean[slugEntry[0]]) {
    const taken = takenSlugs.get(input.collection) ?? new Set<string>();
    takenSlugs.set(input.collection, taken);
    let candidate = clean[slugEntry[0]] as string;
    for (let suffix = 2; taken.has(candidate); suffix += 1) {
      candidate = `${(clean[slugEntry[0]] as string).slice(0, 74)}-${suffix}`;
    }
    taken.add(candidate);
    clean[slugEntry[0]] = candidate;
    slug = candidate;
  }
  const createdBy = input.createdBy ? (ids.all.get(input.createdBy.toLowerCase()) ?? null) : null;
  return {
    record: {
      id: newId,
      collection: input.collection,
      data: clean,
      createdBy,
      slug,
      position: input.position,
      stock: input.stock,
      sample: input.sample,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    },
    dropped,
  };
}

/** A visitor account's stored value: its new id, email and role (one the site has, else its default), and the rest. */
export function prepareUser(
  input: PackageUser,
  newId: string,
  auth: AppAuth | null,
): { value: Record<string, unknown>; roleChanged: boolean } {
  const roles = auth?.roles ?? [];
  const role = roles.includes(input.role) ? input.role : (auth?.defaultRole ?? input.role);
  const extra: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(input.extra)) {
    if (['id', 'email', 'role', '__proto__', 'constructor', 'prototype'].includes(name)) continue;
    if (/token|hash|secret|password|session|code/i.test(name)) continue;
    extra[name] = item;
  }
  return {
    value: { ...extra, id: newId, email: input.email.toLowerCase(), role },
    roleChanged: role !== input.role,
  };
}
