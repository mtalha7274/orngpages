import { describe, expect, it } from 'vitest';
import { normalizeDomainInput } from './index';

describe('normalizeDomainInput (B12.7.1)', () => {
  it.each([
    ['ACME.COM', { apexHostname: 'acme.com', hostname: 'www.acme.com' }],
    ['https://acme.com/path?query=1', { apexHostname: 'acme.com', hostname: 'www.acme.com' }],
    ['acme.com:8080', { apexHostname: 'acme.com', hostname: 'www.acme.com' }],
    ['acme.com.', { apexHostname: 'acme.com', hostname: 'www.acme.com' }],
    ['www.acme.com', { apexHostname: 'acme.com', hostname: 'www.acme.com' }],
    ['  acme.com  ', { apexHostname: 'acme.com', hostname: 'www.acme.com' }],
  ])('accepts %s', (input, expected) => {
    expect(normalizeDomainInput(input)).toEqual(expected);
  });

  it.each([
    ['not a domain'],
    ['192.168.1.1'],
    ['203.0.113.10'],
    ['www.www.acme.com'],
    ['acme'],
    [''],
    ['   '],
    ['-acme.com'],
    ['acme-.com'],
  ])('rejects %s', (input) => {
    expect(normalizeDomainInput(input)).toBeNull();
  });
});
