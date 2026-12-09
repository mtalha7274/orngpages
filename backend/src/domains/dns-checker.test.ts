import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import { DnsChecker } from './dns-checker';
import type { DnsRecordType, DnsResolverPort } from './dns-resolver';
import type { PinnedFetchOptions, PinnedFetchResult, PinnedFetcher } from './pinned-fetch';

const CONFIG_ENV = {
  SITES_CNAME_TARGET: 'sites.orngpages.app',
  SITES_IPV4: '203.0.113.10',
  DNS_RESOLVERS: '1.1.1.1,8.8.8.8,9.9.9.9',
  TLS_ASK_SECRET: 'a-test-secret-at-least-16-chars',
};

const connection = { apexHostname: 'acme.com', hostname: 'www.acme.com' };

/** B12.7.2: a `DnsResolverPort` returning canned per-(host,type) answers, the same for every resolver
 * server unless a scenario overrides one specifically. */
class FakeDnsResolver implements DnsResolverPort {
  constructor(private readonly answers: Record<string, string[]>) {}

  async resolve(_server: string, hostname: string, type: DnsRecordType): Promise<string[]> {
    return this.answers[`${type}:${hostname}`] ?? [];
  }
}

/** B14.7.2: a `PinnedFetcher` returning a canned status/body, and recording the `ip` it was asked to
 * connect to so the pinning behavior itself is testable. */
class FakePinnedFetcher implements PinnedFetcher {
  calls: { hostname: string; ip: string; options: PinnedFetchOptions }[] = [];

  constructor(private readonly response: { status: number; body: string }) {}

  async fetch(
    hostname: string,
    ip: string,
    options: PinnedFetchOptions,
  ): Promise<PinnedFetchResult> {
    this.calls.push({ hostname, ip, options });
    return { status: this.response.status, text: () => Promise.resolve(this.response.body) };
  }
}

function checkerWith(resolver: DnsResolverPort, pinnedFetcher: PinnedFetcher): DnsChecker {
  return new DnsChecker(resolver, pinnedFetcher, new AppConfigService(CONFIG_ENV));
}

const VALID_HMAC = createHmac('sha256', CONFIG_ENV.TLS_ASK_SECRET)
  .update('www.acme.com')
  .digest('hex');

describe('DnsChecker (B12.4.1-2)', () => {
  it('reports both records missing before anything is set up', async () => {
    const checker = checkerWith(
      new FakeDnsResolver({}),
      new FakePinnedFetcher({ status: 200, body: VALID_HMAC }),
    );
    const result = await checker.check(connection);
    expect(result.records.map((record) => record.finding)).toEqual(['missing', 'missing']);
    expect(result.reachable).toBe(false);
  });

  it('accepts a correct CNAME on www and a correct A on the apex, then proves reachability', async () => {
    const pinnedFetcher = new FakePinnedFetcher({ status: 200, body: VALID_HMAC });
    const checker = checkerWith(
      new FakeDnsResolver({
        'A:acme.com': ['203.0.113.10'],
        'CNAME:www.acme.com': ['sites.orngpages.app'],
      }),
      pinnedFetcher,
    );
    const result = await checker.check(connection);
    expect(result.records.map((record) => record.finding)).toEqual(['found', 'found']);
    expect(result.reachable).toBe(true);
    // B14.1.3: the reachability check must connect to our own SITES_IPV4, never to the domain itself.
    expect(pinnedFetcher.calls).toEqual([
      {
        hostname: 'www.acme.com',
        ip: '203.0.113.10',
        options: { path: '/.well-known/orngpages-verify', protocol: 'http', timeoutMs: 5_000 },
      },
    ]);
  });

  it('accepts CNAME flattening: an A record on www equal to SITES_IPV4 counts as found', async () => {
    const checker = checkerWith(
      new FakeDnsResolver({
        'A:acme.com': ['203.0.113.10'],
        'A:www.acme.com': ['203.0.113.10'],
      }),
      new FakePinnedFetcher({ status: 200, body: VALID_HMAC }),
    );
    const result = await checker.check(connection);
    expect(result.records[1]).toMatchObject({ finding: 'found', observedValue: '203.0.113.10' });
  });

  it('flags a parked apex A record as wrong with a hint naming the bad value', async () => {
    const checker = checkerWith(
      new FakeDnsResolver({
        'A:acme.com': ['34.120.1.8'],
        'CNAME:www.acme.com': ['sites.orngpages.app'],
      }),
      new FakePinnedFetcher({ status: 200, body: VALID_HMAC }),
    );
    const result = await checker.check(connection);
    expect(result.records[0]).toMatchObject({ finding: 'wrong', observedValue: '34.120.1.8' });
    expect(result.records[0]!.hint).toContain('203.0.113.10');
  });

  it('treats resolver disagreement (no strict majority) as missing rather than guessing', async () => {
    let call = 0;
    const disagreeingResolver: DnsResolverPort = {
      resolve: async (_server, hostname, type) => {
        call += 1;
        if (`${type}:${hostname}` === 'A:acme.com') {
          // Three resolvers, three different answers: no majority.
          return [`203.0.113.${call}`];
        }
        return [];
      },
    };
    const result = await checkerWith(
      disagreeingResolver,
      new FakePinnedFetcher({ status: 200, body: VALID_HMAC }),
    ).check(connection);
    expect(result.records[0]!.finding).toBe('missing');
  });

  it("isn't reachable when DNS looks right but the well-known check fails", async () => {
    const checker = checkerWith(
      new FakeDnsResolver({
        'A:acme.com': ['203.0.113.10'],
        'CNAME:www.acme.com': ['sites.orngpages.app'],
      }),
      new FakePinnedFetcher({ status: 200, body: 'wrong-hmac' }),
    );
    const result = await checker.check(connection);
    expect(result.reachable).toBe(false);
  });

  it("isn't reachable when the pinned fetch itself fails (e.g. our own server unreachable)", async () => {
    const failingFetcher: PinnedFetcher = {
      fetch: () => Promise.reject(new Error('connection refused')),
    };
    const checker = checkerWith(
      new FakeDnsResolver({
        'A:acme.com': ['203.0.113.10'],
        'CNAME:www.acme.com': ['sites.orngpages.app'],
      }),
      failingFetcher,
    );
    const result = await checker.check(connection);
    expect(result.reachable).toBe(false);
  });
});
