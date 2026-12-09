import { describe, expect, it } from 'vitest';
import { findOrphanFolders } from './storage-orphans';

const live = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const softDeleted = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';
const gone = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d';

describe('findOrphanFolders (DATA-DELETION X3.2)', () => {
  it('finds only site folders whose row is gone', () => {
    expect(findOrphanFolders([live, softDeleted, gone], [live, softDeleted])).toEqual([gone]);
  });

  it('never touches _library or other non-site folders', () => {
    expect(findOrphanFolders(['_library', 'templates', 'tmp-123', gone.slice(0, 20)], [])).toEqual(
      [],
    );
  });

  it('matches ids regardless of case', () => {
    expect(findOrphanFolders([live.toUpperCase()], [live])).toEqual([]);
  });
});
