import { isCodeFilePath } from '@repo/shared';
import {
  APP_FILES,
  AppSchemaSchema,
  checkRule,
  importRefusal,
  parseRule,
  pathRefusal,
} from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { appAiReferenceText, appReferenceText, RULE_EXAMPLES } from './app-reference';
import { checkEditAllowed } from './code-store.service';

const collection = AppSchemaSchema.parse({
  version: 1,
  collections: {
    products: {
      label: 'Products',
      kind: 'content',
      fields: {
        name: { type: 'text' },
        active: { type: 'boolean' },
        category: { type: 'select', options: ['rings', 'necklaces'] },
        stock: { type: 'stock' },
      },
    },
  },
}).collections.products!;

describe('app reference (DY1.8)', () => {
  it('only shows rules that parse and pass the checker', () => {
    const problems = RULE_EXAMPLES.map((example) => ({
      rule: example.rule,
      problems: checkRule(parseRule(example.rule), { operation: 'list', collection }),
    }));
    expect(problems).toEqual(
      RULE_EXAMPLES.map((example) => ({ rule: example.rule, problems: [] })),
    );
  });

  it('names every app file, and those files are allowed', () => {
    // AI-KEYS-PLAN AK8.2: app/ai.json is in the AI reference, given only where AI is on or asked for.
    const text = `${appReferenceText()}\n${appAiReferenceText()}`;
    for (const path of APP_FILES) {
      expect(text).toContain(path);
      expect(isCodeFilePath(path)).toBe(true);
      expect(pathRefusal(path)).toBeNull();
    }
    expect(text).not.toMatch(/—/);
  });

  it('refuses a backend of its own, with the platform way instead', () => {
    const refused = [
      'src/api/products.ts',
      'api/orders.ts',
      'server/index.ts',
      'src/pages/api/checkout.ts',
      'app/api/route.ts',
      '.env',
      'src/db/schema.sql',
      'prisma/schema.prisma',
      'app/routes.json',
      'APP.md',
    ];
    expect(refused.filter((path) => pathRefusal(path) === null)).toEqual([]);
    for (const path of refused) {
      expect(() => checkEditAllowed({ kind: 'write', path, content: '' })).toThrow(
        /can't be created/,
      );
    }
    expect(
      ['src/pages/Shop.tsx', 'src/data/menu.json', 'notes/api.md', 'app/schema.json'].map((path) =>
        pathRefusal(path),
      ),
    ).toEqual([null, null, null, null]);
    expect(() => checkEditAllowed({ kind: 'delete', path: 'src/api/old.ts' })).not.toThrow();
    expect(importRefusal('firebase')).toContain('already has a database');
    expect(importRefusal('express')).toContain('no server code');
    expect(importRefusal('@stripe/stripe-js')).toContain('store kit');
    expect(importRefusal('react')).toBeNull();
    expect(importRefusal('./Card')).toBeNull();
  });
});
