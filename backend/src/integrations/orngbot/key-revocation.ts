import { Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { EntityManager } from 'typeorm';
import { ORNGBOT_JOBS } from './jobs';

/**
 * ORNGBOT-CONNECT-PLAN OC2.10: a connection's key, sealed as stored, for a key OrngPages lets go of without Disconnect:
 * a project moved to another account, purged, or its account deleted. The row goes with the move or the delete, so
 * the job carries the sealed key; only the worker opens it, to give it back to OrngBot.
 */
export interface OrngBotRevokeKeyJob {
  projectId: string;
  keyVersion: string;
  /** base64 */
  iv: string;
  /** base64 */
  ciphertext: string;
  /** base64 */
  authTag: string;
}

interface SealedRow {
  projectId: string;
  keyVersion: string;
  iv: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

const logger = new Logger('OrngBotKeyRevocation');

/** The sealed keys of a project's OrngBot connection, or of every project an account has (deleted ones included). */
export async function sealedOrngBotKeys(
  manager: EntityManager,
  of: { projectId: string } | { userId: string },
): Promise<OrngBotRevokeKeyJob[]> {
  const byAccount = 'userId' in of;
  const rows = (await manager.query(
    `SELECT i."projectId", i."keyVersion", i.iv, i.ciphertext, i."authTag"
       FROM project_integrations i
       ${byAccount ? 'JOIN projects p ON p.id = i."projectId" WHERE p."userId" = $1' : 'WHERE i."projectId" = $1'}
        AND i.kind = 'orngbot' AND i.ciphertext IS NOT NULL AND i.iv IS NOT NULL
        AND i."authTag" IS NOT NULL AND i."keyVersion" IS NOT NULL`,
    [byAccount ? of.userId : of.projectId],
  )) as SealedRow[];
  return rows.map((row) => ({
    projectId: row.projectId,
    keyVersion: row.keyVersion,
    iv: row.iv.toString('base64'),
    ciphertext: row.ciphertext.toString('base64'),
    authTag: row.authTag.toString('base64'),
  }));
}

/**
 * Queues each key's revoke, retried for about four hours while OrngBot is unreachable. A failure to queue is logged and
 * never stops the move or delete that let the key go: the key then stays live on OrngBot, where the owner can revoke
 * it on the Developers page.
 */
export async function queueOrngBotKeyRevokes(
  queue: Queue | undefined,
  keys: OrngBotRevokeKeyJob[],
): Promise<void> {
  for (const key of keys) {
    // eslint-disable-next-line no-await-in-loop -- one per connected project, a handful at most
    await (
      queue
        ? queue.add(ORNGBOT_JOBS.revokeKey, key, {
            attempts: 8,
            backoff: { type: 'exponential', delay: 60_000 },
            removeOnComplete: true,
            removeOnFail: true,
          })
        : Promise.reject(new Error('no integrations queue'))
    ).catch((error: unknown) =>
      logger.warn(`orngbot.revoke_queue_failed projectId=${key.projectId} ${String(error)}`),
    );
  }
}
