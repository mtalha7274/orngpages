import { describe, expect, it } from 'vitest';
import {
  dataShape,
  homeTextFromLinked,
  isDataLinkPath,
  linkedCopy,
  recordPageCollections,
  sameData,
} from './data-link';

const home = JSON.stringify({
  version: 1,
  collections: {
    menu: {
      label: 'Menu',
      kind: 'content',
      fields: { name: { type: 'text' }, slug: { type: 'slug', from: 'name' } },
      pages: { path: '/menu/:slug', file: 'src/pages/MenuItem.tsx' },
    },
    bookings: { label: 'Bookings', kind: 'user-data', fields: { day: { type: 'date' } } },
  },
});

describe('data link files (SHARED-DATA-PLAN SD2)', () => {
  it('knows the four shared files', () => {
    expect(isDataLinkPath('app/schema.json')).toBe(true);
    expect(isDataLinkPath('app/settings.json')).toBe(true);
    expect(isDataLinkPath('app/ai.json')).toBe(false);
    expect(isDataLinkPath('src/pages/Home.tsx')).toBe(false);
  });

  it("leaves the home's record pages out of the linked copy", () => {
    const copy = linkedCopy('app/schema.json', home)!;
    expect(recordPageCollections(copy)).toEqual([]);
    expect(JSON.parse(copy).collections.menu.fields.slug).toEqual({ type: 'slug', from: 'name' });
    expect(recordPageCollections(home)).toEqual(['menu']);
  });

  it('copies the other files as they are, and nothing when the home has none', () => {
    expect(linkedCopy('app/auth.json', '{"version":1}')).toBe('{"version":1}');
    expect(linkedCopy('app/auth.json', null)).toBeNull();
  });

  it('compares meaning, not formatting', () => {
    const copy = linkedCopy('app/schema.json', home)!;
    expect(sameData('app/schema.json', copy, home)).toBe(true);
    const reordered = JSON.stringify({ collections: JSON.parse(copy).collections, version: 1 });
    expect(sameData('app/schema.json', reordered, home)).toBe(true);
    const changed = JSON.parse(copy);
    changed.collections.bookings.fields.time = { type: 'time' };
    expect(sameData('app/schema.json', JSON.stringify(changed), home)).toBe(false);
    expect(sameData('app/auth.json', null, null)).toBe(true);
    expect(sameData('app/auth.json', '{}', null)).toBe(false);
    expect(sameData('app/auth.json', 'not json', 'not json')).toBe(true);
  });

  it("puts the home's record pages back when a linked project changes the schema", () => {
    const changed = JSON.parse(linkedCopy('app/schema.json', home)!);
    changed.collections.bookings.fields.time = { type: 'time' };
    changed.collections.staff = {
      label: 'Staff',
      kind: 'content',
      fields: { name: { type: 'text' } },
    };
    const next = JSON.parse(homeTextFromLinked('app/schema.json', JSON.stringify(changed), home));
    expect(next.collections.menu.pages).toEqual({
      path: '/menu/:slug',
      file: 'src/pages/MenuItem.tsx',
    });
    expect(next.collections.bookings.fields.time).toEqual({ type: 'time' });
    expect(next.collections.staff.pages).toBeUndefined();
    // A collection the linked project removed doesn't come back.
    delete changed.collections.menu;
    expect(
      JSON.parse(homeTextFromLinked('app/schema.json', JSON.stringify(changed), home)).collections
        .menu,
    ).toBeUndefined();
    expect(homeTextFromLinked('app/auth.json', '{"a":1}', null)).toBe('{"a":1}');
  });

  it('reads the lists and roles of a setup', () => {
    expect(dataShape(home, '{"version":1,"roles":["member","staff"]}')).toEqual({
      collections: ['menu', 'bookings'],
      roles: ['member', 'staff'],
    });
    expect(dataShape(null, undefined)).toEqual({ collections: [], roles: [] });
  });
});
