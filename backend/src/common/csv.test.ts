import { describe, expect, it } from 'vitest';
import { csvCell } from './csv';

describe('csvCell (CE6.3)', () => {
  it('neutralises formulas in text', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell('\rx')).toBe(`"'\rx"`);
  });

  it('keeps numbers, plain text and empties as they are', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('Jane, Doe')).toBe('"Jane, Doe"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('true');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });
});
