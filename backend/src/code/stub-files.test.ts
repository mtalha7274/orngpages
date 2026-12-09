import { describe, expect, it } from 'vitest';
import { isStubFile, stubFileProblems } from './stub-files';

describe('stub files (2026-11-11 eval: a screen written as its imports only)', () => {
  it('knows a file that is only imports and comments', () => {
    expect(
      isStubFile(
        "import { ShopSearch, useQuery } from '@orngpages/site-kit'; import ProductCard from '../components/ProductCard';",
      ),
    ).toBe(true);
    expect(
      isStubFile("import type { ReactNode } from 'react';\n// the rest\nimport './x.css';\n"),
    ).toBe(true);
    expect(
      isStubFile(
        "import { Link } from '@orngpages/site-kit';\nexport default function A() { return null; }",
      ),
    ).toBe(false);
    expect(isStubFile("export { default } from './Shop';")).toBe(false);
  });

  it('names changed screens only, never unchanged files or other paths', () => {
    const stub = "import ProductCard from '../components/ProductCard';";
    const current = new Map([['src/pages/Old.tsx', stub]]);
    const files = new Map([
      ['src/pages/Old.tsx', stub],
      ['src/pages/Shop.tsx', stub],
      ['src/lib/setup.ts', "import './polyfill';"],
    ]);
    expect(stubFileProblems(current, files).map((problem) => problem.file)).toEqual([
      'src/pages/Shop.tsx',
    ]);
  });
});
