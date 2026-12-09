import { describe, expect, it } from 'vitest';
import { loginPathFor, sanitizeNextPath } from './next-path';

describe('sanitizeNextPath', () => {
  it.each([
    ['/projects/p1/contacts?status=NEW#top', '/projects/p1/contacts?status=NEW#top'],
    ['/billing', '/billing'],
  ])('keeps same-origin path %s', (input, expected) => {
    expect(sanitizeNextPath(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    'billing',
    '//evil.example',
    '/\\evil.example',
    'https://evil.example/login',
  ])('falls back to / for %s', (input) => {
    expect(sanitizeNextPath(input)).toBe('/');
  });
});

describe('loginPathFor', () => {
  it('encodes the current location as next', () => {
    expect(loginPathFor({ pathname: '/projects/p1', search: '?tab=preview', hash: '' })).toBe(
      '/login?next=%2Fprojects%2Fp1%3Ftab%3Dpreview',
    );
  });

  it('omits next for the home page', () => {
    expect(loginPathFor({ pathname: '/', search: '', hash: '' })).toBe('/login');
  });
});
