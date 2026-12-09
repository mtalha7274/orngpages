import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SlugSchema, slugify } from './slug';

describe('slugify', () => {
  it('lowercases, strips accents, and hyphenates', () => {
    expect(slugify('Crystal Clear Pools!')).toBe('crystal-clear-pools');
    expect(slugify('Café Löwe & Co.')).toBe('cafe-lowe-co');
  });

  it('collapses repeated separators and trims edges', () => {
    expect(slugify('  --Hello   World--  ')).toBe('hello-world');
  });
});

describe('SlugSchema', () => {
  it('accepts a valid slug', () => {
    expect(SlugSchema.safeParse('crystal-clear-pools').success).toBe(true);
  });

  it.each(['ab', 'Has-Caps', 'double--hyphen', '-leading', 'trailing-', 'has_underscore'])(
    'rejects %s',
    (value) => {
      expect(SlugSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('RESERVED_SLUGS', () => {
  it('reserves core subdomains', () => {
    expect(RESERVED_SLUGS.has('www')).toBe(true);
    expect(RESERVED_SLUGS.has('admin')).toBe(true);
    expect(RESERVED_SLUGS.has('crystal-clear-pools')).toBe(false);
  });

  it.each([
    'mail',
    'shop',
    'send',
    'sites',
    'www',
    'admin',
    'api',
    'assets',
    'auth',
    'fn',
    'widget',
  ])('reserves the system name %s', (name) => {
    expect(RESERVED_SLUGS.has(name)).toBe(true);
  });
});
