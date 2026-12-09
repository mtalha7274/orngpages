import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/**
 * OPEN-SOURCE-PLAN OS1.3: the public build compiles without the hosted code, so nothing outside `cloud/` imports
 * from it. Hosted code reaches the core through ports (`edition/ports.ts`) and the edition's module lists.
 */
describe('the core never imports cloud/', () => {
  it('has no import of cloud/ outside it', () => {
    const offenders = files(SRC)
      .map((path) => relative(SRC, path))
      .filter((path) => !path.startsWith('cloud/'))
      .flatMap((path) => {
        const source = readFileSync(join(SRC, path), 'utf8');
        return [...source.matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)]
          .map((match) => relative(SRC, resolve(dirname(join(SRC, path)), match[1]!)))
          .filter((target) => target === 'cloud' || target.startsWith('cloud/'))
          .map((target) => `${path} → ${target}`);
      });
    expect(offenders).toEqual([]);
  });
});
