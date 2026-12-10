import { describe, expect, it } from 'vitest';
import { computeLiveUrl, siteOrigin } from './live-url';

const https = { ROOT_DOMAIN: 'example.net', APP_URL: 'https://app.example.com' };
const local = { ROOT_DOMAIN: 'orngpages.localhost', APP_URL: 'http://orngpages.localhost' };

describe('siteOrigin', () => {
  it("uses the dashboard's scheme", () => {
    expect(siteOrigin('acme.example.net', https)).toBe('https://acme.example.net');
    expect(siteOrigin('acme.orngpages.localhost', local)).toBe('http://acme.orngpages.localhost');
  });
});

describe('computeLiveUrl', () => {
  const project = { status: 'PUBLISHED' as const, slug: 'acme', customDomain: null };

  it('is the site under the sites domain, on https for a server and http for a local trial', () => {
    expect(computeLiveUrl(project, https)).toBe('https://acme.example.net');
    expect(computeLiveUrl(project, local)).toBe('http://acme.orngpages.localhost');
  });

  it('is the custom domain once one is connected', () => {
    expect(computeLiveUrl({ ...project, customDomain: 'www.acme.com' }, https)).toBe(
      'https://www.acme.com',
    );
  });

  it('is null until the site is published', () => {
    expect(computeLiveUrl({ ...project, status: 'DRAFT' }, https)).toBeNull();
  });
});
