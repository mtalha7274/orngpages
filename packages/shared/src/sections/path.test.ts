import { describe, expect, it } from 'vitest';
import { getAtPath, PathError, setAtPath } from './path';

describe('getAtPath', () => {
  it('reads a top-level field', () => {
    expect(getAtPath({ headline: 'Hi' }, 'headline')).toBe('Hi');
  });

  it('reads a nested indexed field', () => {
    expect(getAtPath({ items: [{ title: 'A' }, { title: 'B' }] }, 'items.1.title')).toBe('B');
  });

  it('throws INDEX_OUT_OF_RANGE for an out-of-bounds index', () => {
    expect(() => getAtPath({ items: [] }, 'items.0.title')).toThrow(PathError);
    try {
      getAtPath({ items: [] }, 'items.0.title');
    } catch (error) {
      expect((error as PathError).code).toBe('INDEX_OUT_OF_RANGE');
    }
  });

  it('throws INVALID_PATH when the shape does not match', () => {
    try {
      getAtPath({ headline: 'Hi' }, 'headline.nested');
    } catch (error) {
      expect((error as PathError).code).toBe('INVALID_PATH');
    }
  });
});

describe('setAtPath', () => {
  it('sets a top-level field without mutating the original', () => {
    const original = { headline: 'Old' };
    const result = setAtPath(original, 'headline', 'New');
    expect(result).toEqual({ headline: 'New' });
    expect(original.headline).toBe('Old');
  });

  it('sets a nested indexed field, copying only the touched array/object', () => {
    const original = { items: [{ title: 'A' }, { title: 'B' }] };
    const result = setAtPath(original, 'items.1.title', 'B2');
    expect(result.items[1]!.title).toBe('B2');
    expect(result.items[0]).toBe(original.items[0]); // untouched sibling is structurally shared
    expect(original.items[1]!.title).toBe('B');
  });

  it('round-trips: setAtPath then getAtPath returns the new value', () => {
    const result = setAtPath({ items: [{ title: 'A' }] }, 'items.0.title', 'Z');
    expect(getAtPath(result, 'items.0.title')).toBe('Z');
  });
});
