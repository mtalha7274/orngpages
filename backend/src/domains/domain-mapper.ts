import type { DomainConnection, DomainDiagnostics, DomainState } from '@repo/shared/domains';
import type { DomainInstructionsBuilder } from './domain-instructions';
import type { DomainConnectionEntity } from '../database/entities';

export interface StoredDiagnostics extends DomainDiagnostics {
  /** Bookkeeping for B12.4.4's "3 consecutive checks" rule — not part of the public `DomainDiagnostics`
   * shape, so it's stashed here rather than adding a column for it. */
  consecutiveFailures?: number;
  /** N3.1: checks in a row a previously found record has read `missing`, keyed `"<type> <host>"`. */
  missStreaks?: Record<string, number>;
}

export function toDomainConnectionResponse(entity: DomainConnectionEntity): DomainConnection {
  return {
    id: entity.id,
    projectId: entity.projectId,
    hostname: entity.hostname,
    apexHostname: entity.apexHostname,
    includeApex: entity.includeApex,
    redirectApexToWww: entity.redirectApexToWww,
    status: entity.status === 'REMOVED' ? 'STALE' : entity.status,
    registrarHint: (entity.registrarHint as DomainConnection['registrarHint']) ?? null,
    checkCount: entity.checkCount,
    lastCheckedAt: entity.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: entity.nextCheckAt?.toISOString() ?? null,
    connectedAt: entity.connectedAt?.toISOString() ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toDomainState(
  entity: DomainConnectionEntity,
  instructionsBuilder: DomainInstructionsBuilder,
): DomainState {
  const stored = (entity.diagnostics as StoredDiagnostics | null) ?? {
    records: [],
    tlsReady: false,
  };
  return {
    connection: toDomainConnectionResponse(entity),
    instructions: instructionsBuilder.build(
      (entity.registrarHint as DomainState['instructions']['registrar']) ?? 'other',
    ),
    diagnostics: {
      records: stored.records,
      tlsReady: stored.tlsReady,
      ...(stored.reachable === undefined ? {} : { reachable: stored.reachable }),
      ...(stored.extraRecords ? { extraRecords: stored.extraRecords } : {}),
    },
  };
}
