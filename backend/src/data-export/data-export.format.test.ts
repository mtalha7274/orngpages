import { describe, expect, it } from 'vitest';
import { exportedUser, fileSlug, objectsToCsv, usersCsv } from './data-export.format';

describe('data export (CE6.1)', () => {
  it('exports accounts without hashes, tokens or sessions', () => {
    const user = exportedUser({
      id: '019a5b2c-0000-7000-8000-000000000000',
      email: 'a@b.co',
      role: 'member',
      passwordHash: '$argon2id$secret',
      token: 'tok',
      sessions: ['s1'],
    });
    expect(user).toEqual({
      id: '019a5b2c-0000-7000-8000-000000000000',
      email: 'a@b.co',
      role: 'member',
      joinedAt: expect.any(String),
    });
    const csv = usersCsv([user!]);
    expect(csv).not.toMatch(/argon|tok|s1/);
    expect(exportedUser({ email: 'x@y.z' })).toBeNull();
  });

  it('runs every cell through csvCell (formulas escaped)', () => {
    const csv = objectsToCsv([{ id: '1', name: '=HYPERLINK("x")', extra: '+1' }], ['id', 'name']);
    expect(csv.startsWith('﻿id,name,extra\r\n')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain("'+1");
  });

  it('makes safe file names', () => {
    expect(fileSlug("Joe's Pools & Spa")).toBe('joe-s-pools-spa');
    expect(fileSlug('***')).toBe('data');
  });
});
