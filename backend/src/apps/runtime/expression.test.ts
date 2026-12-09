import { describe, expect, it } from 'vitest';
import { expression } from './expression';
describe('declarative action expressions', () => {
  it('composes values without evaluating code', () => {
    expect(
      expression(
        {
          ownerId: { $ref: 'auth.id' },
          total: { $op: 'multiply', args: [{ $ref: 'input.quantity' }, 4] },
        },
        { auth: { id: 'a' }, input: { quantity: 3 } },
      ),
    ).toEqual({ ownerId: 'a', total: 12 });
    expect(expression({ $op: 'length', args: [{ $ref: 'rows' }] }, { rows: [1, 2] })).toBe(2);
  });
  it('refuses prototype traversal, executable operations and excessive depth', () => {
    expect(() => expression({ $ref: 'input.constructor' }, { input: {} })).toThrow(
      'Invalid reference',
    );
    expect(() => expression({ $op: 'eval', args: ['process.env'] }, {})).toThrow('Unknown');
    expect(() => expression(1, {}, 21)).toThrow('deep');
    expect(() => expression({ $ref: 'large' }, { large: 'x'.repeat(100_001) })).toThrow('large');
    expect(() => expression({ $op: 'multiply', args: [1e308, 1e308] }, {})).toThrow('finite');
    expect(() => expression({ $op: 'add', args: ['invalid', 1] }, {})).toThrow('finite');
  });
});
