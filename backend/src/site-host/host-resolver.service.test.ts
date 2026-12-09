import { describe, expect, it } from 'vitest';
import { HostResolverService } from './host-resolver.service';

// `normalize` touches none of the injected dependencies, so a bare instance is enough (B10.3.1).
const resolver = new HostResolverService(
  {} as never,
  {} as never,
  {} as never,
  {} as never,
  {} as never,
);

describe('HostResolverService.normalize (B10.3.1)', () => {
  it('lowercases the host', () => {
    expect(resolver.normalize('Acme.Lvh.Me')).toBe('acme.lvh.me');
  });

  it('strips a trailing port', () => {
    expect(resolver.normalize('acme.lvh.me:3001')).toBe('acme.lvh.me');
  });

  it('strips a trailing dot', () => {
    expect(resolver.normalize('acme.lvh.me.')).toBe('acme.lvh.me');
  });

  it('combines all three', () => {
    expect(resolver.normalize('Acme.Lvh.Me.:3001')).toBe('acme.lvh.me');
  });
});

describe('HostResolverService.isPlatformHost (O32)', () => {
  const withRoot = new HostResolverService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {
      get: () => ({ ROOT_DOMAIN: 'orng.site' }),
    } as never,
  );

  it('is true for a site subdomain, in any case and with a port', () => {
    expect(withRoot.isPlatformHost('Acme.Orng.Site:443')).toBe(true);
  });

  it('is false for a custom domain, including one that only ends in the same letters', () => {
    expect(withRoot.isPlatformHost('www.thepocketkitty.com')).toBe(false);
    expect(withRoot.isPlatformHost('evilorng.site')).toBe(false);
  });
});
