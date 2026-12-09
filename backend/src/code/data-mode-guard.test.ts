import { describe, expect, it } from 'vitest';
import { type FileEdit, touchesDataMode } from './code-store.service';

const write: FileEdit = { kind: 'write', path: 'app/data.json', content: '{"mode":"live"}' };
const edits: FileEdit[][] = [
  [write],
  [{ kind: 'replace', path: 'app/data.json', old: 'sample', new: 'live' }],
  [{ kind: 'delete', path: 'app/data.json' }],
  [{ kind: 'rename', from: 'app/data.json', to: 'app/old.json' }],
  [{ kind: 'rename', from: 'app/x.json', to: 'app/data.json' }],
];

describe("app/data.json is the platform's (BUILDER-ENHANCEMENTS K2, MCP-SERVER-PLAN MC11.11)", () => {
  it.each(edits)('refuses our builder and outside AI tools: %j', (edit) => {
    expect(touchesDataMode({ source: 'AI' }, [edit])).toBe(true);
    expect(touchesDataMode({ source: 'EXTERNAL' }, [edit])).toBe(true);
  });

  it("lets the owner's own saves and the platform's through", () => {
    for (const source of ['OWNER', 'MIGRATION', 'TEMPLATE', 'REVERT', 'IMPORT'] as const) {
      expect(touchesDataMode({ source }, [write])).toBe(false);
    }
  });

  it('ignores edits to other files', () => {
    expect(
      touchesDataMode({ source: 'EXTERNAL' }, [
        { kind: 'write', path: 'app/seed.json', content: '{}' },
      ]),
    ).toBe(false);
  });
});
