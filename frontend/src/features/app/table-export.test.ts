import { describe, expect, it, vi } from 'vitest';
import { csvCell, downloadTableCsv } from './table-export';

describe('table CSV exports', () => {
  it('quotes separators, newlines and double quotes', () => {
    expect(csvCell('A, B\n"quoted"')).toBe('"A, B\n""quoted"""');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(1299)).toBe('"1299"');
    expect(csvCell(['a', 'b'])).toBe('"[""a"",""b""]"');
  });
  it('neutralizes formulas in text while preserving real numeric values', () => {
    for (const value of ['=1+1', '+SUM(A1)', '-2+3', '@SUM(A1)', '\t=1+1']) {
      expect(csvCell(value)).toBe(`"'${value}"`);
    }
    expect(csvCell(-24)).toBe('"-24"');
  });
  it('exports every page instead of only the rows currently displayed', async () => {
    const OriginalURL = URL;
    let blob: Blob | undefined;
    vi.stubGlobal(
      'URL',
      class extends OriginalURL {
        static override createObjectURL(value: Blob) {
          blob = value;
          return 'blob:csv-test';
        }
        static override revokeObjectURL() {}
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const load = vi.fn<(offset: number) => Promise<{ rows: string[][]; total: number }>>(
      async (offset) => ({
        rows: Array.from({ length: Math.min(100, 235 - offset) }, (_, index) => [
          `Row ${offset + index + 1}`,
        ]),
        total: 235,
      }),
    );
    try {
      await downloadTableCsv('rows.csv', ['Name'], load);
      expect(load.mock.calls.map(([offset]) => offset)).toEqual([0, 100, 200]);
      const text = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.addEventListener(
          'load',
          () => resolve(typeof reader.result === 'string' ? reader.result : ''),
          { once: true },
        );
        reader.readAsText(blob!);
      });
      expect(text.split('\r\n')).toHaveLength(236);
      expect(text).toContain('"Row 235"');
      expect(click).toHaveBeenCalledOnce();
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
