import { connect as tlsConnect } from 'node:tls';
import { normalizeDomainInput } from '@repo/shared/domains';
import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import { DomainConnectionEntity } from '../database/entities';
import { NodeDnsResolver } from '../domains/dns-resolver';
import { RegistrarDetector } from '../domains/registrar-detector';

interface TlsStatus {
  ok: boolean;
  detail: string;
}

function checkTls(hostname: string): Promise<TlsStatus> {
  return new Promise((resolve) => {
    const socket = tlsConnect(
      { host: hostname, port: 443, servername: hostname, timeout: 5_000 },
      () => {
        const cert = socket.getPeerCertificate();
        const issuer = cert.issuer?.O ?? cert.issuer?.CN ?? 'unknown';
        const issuerLabel = Array.isArray(issuer) ? issuer.join(', ') : issuer;
        resolve({
          ok: socket.authorized,
          detail: socket.authorized
            ? `issuer=${issuerLabel} validTo=${cert.valid_to}`
            : (socket.authorizationError?.message ?? 'not authorized'),
        });
        socket.end();
      },
    );
    socket.on('error', (error) => resolve({ ok: false, detail: error.message }));
    socket.setTimeout(5_000, () => {
      socket.destroy();
      resolve({ ok: false, detail: 'connection timed out' });
    });
  });
}

/** `pnpm ops:domain-diagnose <domain>` (B15.4.4): prints every configured resolver's raw answers for the
 * apex A and www CNAME/A records (not just the majority-agreed finding `DnsChecker` reports — an ops
 * diagnostic wants to see disagreement, not have it hidden), any existing `DomainConnection` conflict, the
 * detected registrar, and a live TLS handshake result. */
async function main(): Promise<void> {
  const rawDomain = process.argv[2];
  if (!rawDomain) {
    console.error('Usage: pnpm ops:domain-diagnose <domain>');
    process.exitCode = 1;
    return;
  }

  const normalized = normalizeDomainInput(rawDomain);
  if (!normalized) {
    console.error(`"${rawDomain}" doesn't look like a valid domain.`);
    process.exitCode = 1;
    return;
  }
  const { apexHostname, hostname } = normalized;
  console.log(`Diagnosing ${hostname} (apex ${apexHostname})\n`);

  const config = new AppConfigService(process.env);
  const { SITES_IPV4, SITES_CNAME_TARGET, DNS_RESOLVERS } = config.get('hosting');
  const resolver = new NodeDnsResolver();

  console.log(`Expected: A @ -> ${SITES_IPV4}, CNAME www -> ${SITES_CNAME_TARGET}\n`);

  console.log(`A records for ${apexHostname}:`);
  for (const server of DNS_RESOLVERS) {
    // eslint-disable-next-line no-await-in-loop -- small, sequential, human-read diagnostic output
    const answers = await resolver.resolve(server, apexHostname, 'A');
    console.log(`  ${server}: ${answers.length > 0 ? answers.join(', ') : '(none)'}`);
  }

  console.log(`\nCNAME records for ${hostname}:`);
  for (const server of DNS_RESOLVERS) {
    // eslint-disable-next-line no-await-in-loop
    const answers = await resolver.resolve(server, hostname, 'CNAME');
    console.log(`  ${server}: ${answers.length > 0 ? answers.join(', ') : '(none)'}`);
  }

  console.log(`\nA records for ${hostname} (checked in case of CNAME flattening):`);
  for (const server of DNS_RESOLVERS) {
    // eslint-disable-next-line no-await-in-loop
    const answers = await resolver.resolve(server, hostname, 'A');
    console.log(`  ${server}: ${answers.length > 0 ? answers.join(', ') : '(none)'}`);
  }

  const registrarDetector = new RegistrarDetector(resolver, config);
  const registrar = await registrarDetector.detect(apexHostname);
  console.log(`\nDetected registrar: ${registrar}`);

  console.log('\nTLS handshake:');
  const tls = await checkTls(hostname);
  console.log(`  ${tls.ok ? 'OK' : 'FAILED'}, ${tls.detail}`);

  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    const connections = dataSource.getRepository(DomainConnectionEntity);
    const existing = await connections.find({ where: [{ hostname }, { apexHostname }] });
    console.log(`\nExisting DomainConnection rows for this hostname/apex: ${existing.length}`);
    for (const connection of existing) {
      console.log(
        `  project=${connection.projectId} hostname=${connection.hostname} status=${connection.status} checkCount=${connection.checkCount} lastCheckedAt=${connection.lastCheckedAt?.toISOString() ?? 'never'}`,
      );
    }
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Diagnosis failed', error);
  process.exitCode = 1;
});
