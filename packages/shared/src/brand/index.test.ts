import { describe, expect, it } from 'vitest';
import { modelLabel } from './index';

describe('modelLabel', () => {
  it('reads like a product name', () => {
    expect(modelLabel('grok-4-1-fast-reasoning')).toBe('Grok 4.1 Fast · reasoning');
    expect(modelLabel('grok-4-1-fast-non-reasoning')).toBe('Grok 4.1 Fast · non reasoning');
    expect(modelLabel('grok-4.3')).toBe('Grok 4.3');
  });
});
