import type { AppScope } from '../app-db.service';
import { createHash } from 'node:crypto';
import type { ProjectRequirement, RuleRecord } from '@repo/shared/app';

/** A requirement revision invalidates old evidence even when no source file changed. */
export function verificationKey(
  codeVersionId: string | null,
  requirement: ProjectRequirement,
): string {
  return `${codeVersionId}:${requirement.id}:${createHash('sha256').update(JSON.stringify(requirement)).digest('hex')}`;
}

export async function stateGet<T>(s: AppScope, kind: string, key: string): Promise<T | null> {
  const rows = await s.manager.query<{ value: T }[]>(
    `SELECT value FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind=$3 AND key=$4 AND ("expiresAt" IS NULL OR "expiresAt">now())`,
    [s.projectId, s.env, kind, key],
  );
  return rows[0]?.value ?? null;
}
export async function statePut(
  s: AppScope,
  kind: string,
  key: string,
  value: unknown,
  expiresAt: Date | null = null,
): Promise<void> {
  await s.manager.query(
    `INSERT INTO app_runtime_state ("projectId",env,kind,key,value,"expiresAt") VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT ("projectId",env,kind,key) DO UPDATE SET value=EXCLUDED.value,"expiresAt"=EXCLUDED."expiresAt"`,
    [s.projectId, s.env, kind, key, JSON.stringify(value), expiresAt],
  );
}
export async function stateDelete(s: AppScope, kind: string, key: string): Promise<void> {
  await s.manager.query(
    `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind=$3 AND key=$4`,
    [s.projectId, s.env, kind, key],
  );
}

/** Persist within the record transaction; callers signal Redis only after commit. */
export async function appendRecordEvent(
  s: AppScope,
  collection: string,
  operation: string,
  row: RuleRecord,
): Promise<void> {
  const [event] = await s.manager.query<{ key: string }[]>(
    `INSERT INTO app_runtime_state AS counter ("projectId",env,kind,key,value)
     VALUES ($1,$2,'counter','events','{"next":"1"}'::jsonb)
     ON CONFLICT ("projectId",env,kind,key) DO UPDATE
     SET value=jsonb_build_object('next',((counter.value->>'next')::bigint+1)::text)
     RETURNING lpad(value->>'next',20,'0') AS key`,
    [s.projectId, s.env],
  );
  await statePut(
    s,
    'event',
    event!.key,
    { collection, operation, row },
    new Date(Date.now() + 24 * 60 * 60_000),
  );
}
