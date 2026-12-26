import { describe, expect, it } from 'vitest';
import { namedFiles, publicSecretHold } from './secret-hold';

// Made-up values in the shape of real keys, put together here so no scanner takes this file for a leak.
const STRIPE = ['sk', 'live', '51Habc123DEF456ghi'].join('_');
const AWS = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');

describe('publicSecretHold (CE1.19)', () => {
  it('names the files and never carries the value', () => {
    const files = new Map<string, string | Uint8Array>([
      ['src/b.ts', `const k = '${STRIPE}';`],
      ['src/a.ts', `const k = '${AWS}';`],
      ['src/ok.ts', 'export {};'],
      ['public/images/x.webp', Buffer.from(STRIPE)],
    ]);
    const hold = publicSecretHold('p1', files, [])!;
    expect(hold.files).toEqual(['src/a.ts', 'src/b.ts']);
    expect(hold.findings).toHaveLength(2);
    expect(JSON.stringify(hold)).not.toContain('51Habc');
    expect(JSON.stringify(hold)).not.toContain('AKIA');
  });

  it('is silent for what was confirmed, wherever it moves, and asks again for another key', () => {
    const first = publicSecretHold('p1', new Map([['src/a.ts', STRIPE]]), [])!;
    const moved = new Map([['src/moved.ts', `// ${STRIPE}`]]);
    expect(publicSecretHold('p1', moved, first.findings)).toBeNull();
    moved.set('src/new.ts', AWS);
    const next = publicSecretHold('p1', moved, first.findings)!;
    expect(next.files).toEqual(['src/new.ts']);
    expect(next.key).not.toBe(first.key);
  });

  it('salts the hashes with the project', () => {
    const files = new Map([['src/a.ts', STRIPE]]);
    expect(publicSecretHold('p1', files, [])!.key).not.toBe(publicSecretHold('p2', files, [])!.key);
  });

  it('says names shortly', () => {
    expect(namedFiles(['a.ts'])).toBe('a.ts');
    expect(namedFiles(['a.ts', 'b.ts'])).toBe('a.ts and b.ts');
    expect(namedFiles(['a.ts', 'b.ts', 'c.ts'])).toBe('a.ts and 2 more files');
  });
});
