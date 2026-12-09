import type {
  DomainDiagnostics,
  DomainInstructions,
  DomainState,
  Registrar,
} from '@repo/shared/domains';
import { DOMAIN_ERROR_CODES, normalizeDomainInput } from '@repo/shared/domains';
import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import { emitDomainUpdated } from './events';
import { getMockDb, mockId, type DomainConnectionRecord, saveMockDb } from '../db';
import { conflictError, notFound } from './responses';

const now = () => new Date().toISOString();
const findProject = (projectId: unknown) =>
  getMockDb().projects.find((project) => project.id === projectId);

/** Fake IP/CNAME target the mock's "resolver" checks for — stands in for the real `sites` process (B12.4.2). */
const FAKE_SITES_IPV4 = '203.0.113.10';
const fakeCnameTarget = () => `sites.${env.VITE_ROOT_DOMAIN}`;

/** Deterministic per-hostname pick so a demo domain always shows the same registrar across reloads. */
function detectRegistrar(hostname: string): Registrar {
  let hash = 0;
  for (let index = 0; index < hostname.length; index += 1) {
    hash = (hash * 31 + hostname.charCodeAt(index)) >>> 0;
  }
  const options: Registrar[] = ['godaddy', 'namecheap', 'squarespace', 'other'];
  return options[hash % options.length]!;
}

function buildInstructions(connection: DomainConnectionRecord): DomainInstructions {
  const registrar = connection.registrarHint ?? 'other';
  const ttl = registrar === 'squarespace' ? 'Automatic' : '1 hour';
  return {
    registrar,
    records: [
      { type: 'A', host: '@', value: FAKE_SITES_IPV4, ttl },
      { type: 'CNAME', host: 'www', value: fakeCnameTarget(), ttl },
    ],
  };
}

/** Mock stand-in for `DnsChecker` (B12.4.1): derives status/diagnostics from elapsed time, no real DNS involved.
 * A hostname containing "wrong" permanently simulates a misdirected A record, so the ⚠️ row is demoable. */
function buildDiagnostics(connection: DomainConnectionRecord): {
  status: DomainState['connection']['status'];
  diagnostics: DomainDiagnostics;
} {
  const elapsedMs = Date.now() - Date.parse(connection.createdAt);
  const simulateWrong = connection.apexHostname.includes('wrong');

  const aRecord = simulateWrong
    ? {
        type: 'A',
        host: '@',
        finding: 'wrong' as const,
        observedValue: '34.120.1.8',
        hint: `We see 34.120.1.8. Change it to ${FAKE_SITES_IPV4}`,
      }
    : elapsedMs >= 16_000
      ? {
          type: 'A',
          host: '@',
          finding: 'found' as const,
          observedValue: FAKE_SITES_IPV4,
          hint: null,
        }
      : {
          type: 'A',
          host: '@',
          finding: 'missing' as const,
          observedValue: null,
          hint: "We haven't seen this record yet.",
        };

  const cnameRecord =
    elapsedMs >= 8_000
      ? {
          type: 'CNAME',
          host: 'www',
          finding: 'found' as const,
          observedValue: fakeCnameTarget(),
          hint: null,
        }
      : {
          type: 'CNAME',
          host: 'www',
          finding: 'missing' as const,
          observedValue: null,
          hint: "We haven't seen this record yet.",
        };

  const foundCount = [aRecord, cnameRecord].filter((record) => record.finding === 'found').length;
  const status: DomainState['connection']['status'] = simulateWrong
    ? 'MISCONFIGURED'
    : foundCount === 2
      ? 'CONNECTED'
      : foundCount === 1
        ? 'PARTIAL'
        : 'PENDING_DNS';

  return {
    status,
    diagnostics: { records: [aRecord, cnameRecord], tlsReady: status === 'CONNECTED' },
  };
}

/** Mutates `connection` (and the project, once connected) based on elapsed time — no real resolver to push events. */
function advance(connection: DomainConnectionRecord, projectId: string) {
  const previousStatus = connection.status;
  const { status, diagnostics } = buildDiagnostics(connection);
  connection.status = status;
  connection.lastCheckedAt = now();
  if (status === 'CONNECTED' && !connection.connectedAt) {
    connection.connectedAt = now();
    const project = findProject(projectId);
    if (project) {
      project.customDomain = connection.hostname;
      project.updatedAt = now();
    }
  }
  connection.updatedAt = now();
  saveMockDb();
  if (status !== previousStatus) {
    emitDomainUpdated(projectId);
  }
  return diagnostics;
}

function toState(connection: DomainConnectionRecord, diagnostics: DomainDiagnostics): DomainState {
  return { connection, instructions: buildInstructions(connection), diagnostics };
}

export const domainHandlers = [
  http.get('*/api/v1/projects/:projectId/domain', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const connection = getMockDb().domains[project.id];
    if (!connection) {
      return notFound();
    }
    return HttpResponse.json(toState(connection, advance(connection, project.id)));
  }),

  http.put('*/api/v1/projects/:projectId/domain', async ({ params, request }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const body = (await request.json().catch(() => ({}))) as { domain?: string };
    const normalized = normalizeDomainInput(body.domain ?? '');
    if (!normalized) {
      return conflictError(
        DOMAIN_ERROR_CODES.INVALID_DOMAIN,
        "That doesn't look like a valid domain.",
      );
    }
    const rootDomain = env.VITE_ROOT_DOMAIN.toLowerCase();
    if (
      normalized.apexHostname === rootDomain ||
      normalized.apexHostname.endsWith(`.${rootDomain}`)
    ) {
      return conflictError(
        DOMAIN_ERROR_CODES.SUBDOMAIN_NOT_ALLOWED,
        `${rootDomain} addresses are reserved. Bring a domain you own instead.`,
      );
    }
    const db = getMockDb();
    const takenElsewhere = Object.entries(db.domains).some(
      ([otherProjectId, other]) =>
        otherProjectId !== project.id &&
        other.status === 'CONNECTED' &&
        other.hostname === normalized.hostname,
    );
    if (takenElsewhere) {
      return conflictError(
        DOMAIN_ERROR_CODES.DOMAIN_IN_USE,
        'That domain is already connected to another site.',
      );
    }

    const connection: DomainConnectionRecord = {
      id: mockId('domain'),
      projectId: project.id,
      hostname: normalized.hostname,
      apexHostname: normalized.apexHostname,
      includeApex: true,
      redirectApexToWww: true,
      status: 'PENDING_DNS',
      registrarHint: detectRegistrar(normalized.apexHostname),
      checkCount: 0,
      lastCheckedAt: null,
      nextCheckAt: new Date(Date.now() + 60_000).toISOString(),
      connectedAt: null,
      createdAt: now(),
      updatedAt: now(),
      lastManualCheckAt: null,
    };
    db.domains[project.id] = connection;
    saveMockDb();
    return HttpResponse.json(toState(connection, advance(connection, project.id)));
  }),

  http.post('*/api/v1/projects/:projectId/domain/check', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const connection = getMockDb().domains[project.id];
    if (!connection) {
      return notFound();
    }
    const COOLDOWN_MS = 10_000;
    const elapsedSinceManual = connection.lastManualCheckAt
      ? Date.now() - connection.lastManualCheckAt
      : Infinity;
    if (elapsedSinceManual < COOLDOWN_MS) {
      return HttpResponse.json(
        { error: { code: 'RATE_LIMITED', message: 'Give it a moment before checking again.' } },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil((COOLDOWN_MS - elapsedSinceManual) / 1000)) },
        },
      );
    }
    connection.lastManualCheckAt = Date.now();
    connection.checkCount += 1;
    saveMockDb();
    return HttpResponse.json(toState(connection, advance(connection, project.id)));
  }),

  http.delete('*/api/v1/projects/:projectId/domain', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const db = getMockDb();
    delete db.domains[project.id];
    project.customDomain = null;
    project.updatedAt = now();
    saveMockDb();
    return new HttpResponse(null, { status: 204 });
  }),
];
