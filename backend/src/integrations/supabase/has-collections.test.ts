import { describe, expect, it } from 'vitest';
import { hasCollections } from './supabase-backend.service';

describe('hasCollections', () => {
  it('is yes only for a schema with a table, or one it cannot read', () => {
    expect(hasCollections(JSON.stringify({ collections: {} }))).toBe(false);
    expect(hasCollections(JSON.stringify({ collections: { menu: { fields: {} } } }))).toBe(true);
    // Unreadable or unusual: nothing is taken away on a guess.
    expect(hasCollections('{ not json')).toBe(true);
    expect(hasCollections(JSON.stringify({}))).toBe(true);
  });
});
