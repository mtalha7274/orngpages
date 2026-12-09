import type { ChatCard } from '@repo/shared/agent';
import type { DomainStatus } from '@repo/shared/domains';
import type { ToolResult } from './agent-tool.interface';

const CARD_STATUS: Record<DomainStatus, 'PENDING' | 'VERIFIED' | 'FAILED'> = {
  PENDING_DNS: 'PENDING',
  PARTIAL: 'PENDING',
  CONNECTED: 'VERIFIED',
  MISCONFIGURED: 'FAILED',
  STALE: 'FAILED',
};

/** Shared by both domain tools (B12.6): folds the richer `DomainStatus` down to the `domain` card's
 * simplified `PENDING | VERIFIED | FAILED`. */
export function toDomainCard(result: ToolResult): ChatCard | null {
  if (!result.ok || typeof result.hostname !== 'string' || typeof result.status !== 'string') {
    return null;
  }
  const status = CARD_STATUS[result.status as DomainStatus] ?? 'PENDING';
  const records = Array.isArray(result.records)
    ? (result.records as { type: string; host: string; value: string }[]).map((record) => ({
        type: record.type,
        name: record.host,
        value: record.value,
      }))
    : [];
  return {
    kind: 'domain',
    hostname: result.hostname,
    status,
    records,
    guideUrl: typeof result.guideUrl === 'string' ? result.guideUrl : null,
  };
}
