import { describe, expect, it } from 'vitest';
import { impliedCapabilities, usesBuiltInBackend } from './capabilities';

const files = (code: string) => impliedCapabilities(new Map([['src/pages/Home.tsx', code]]));

describe('our own backend (EXTERNAL-BACKEND-PLAN EB8)', () => {
  it('counts a project that has any of it on, or uses another project’s data', () => {
    expect(usesBuiltInBackend({ capabilities: ['leads', 'secrets'] })).toBe(false);
    expect(usesBuiltInBackend({})).toBe(false);
    for (const id of ['database', 'users', 'files'] as const) {
      expect(usesBuiltInBackend({ capabilities: [id] })).toBe(true);
    }
    expect(usesBuiltInBackend({ capabilities: [], dataHomeId: 'p1' })).toBe(true);
  });

  it('takes useUpload for File storage only when it is the kit’s', () => {
    expect(files("import { Hero, useUpload } from '@orngpages/site-kit';")).toContain('files');
    expect(files("import * as Kit from '@orngpages/site-kit';\nKit.useUpload();")).toContain(
      'files',
    );
    expect(files("import { useUpload } from '../lib/upload';")).toEqual([]);
  });
});
