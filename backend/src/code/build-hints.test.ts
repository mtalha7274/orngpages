import { describe, expect, it } from 'vitest';
import { buildFixHints } from './build-hints';
import { fixJsonFiles } from './json-fixes';

const files = new Map([
  [
    'app/schema.json',
    JSON.stringify({
      version: 1,
      collections: {
        quote_requests: {
          kind: 'user-data',
          fields: { name: { type: 'text' }, notes: { type: 'text', hidden: true } },
        },
      },
    }),
  ],
]);

// BQ9: the 2026-10-18 benchmark's refusals, word for word.
describe('buildFixHints', () => {
  it('shows the action and auth shapes when those files are wrong', () => {
    const hints = buildFixHints(
      'app/actions.json: actions.requestTable.steps.create: Unrecognized key: "fields"\napp/auth.json: (root): Default role must be declared; owner is reserved',
      files,
    ).join('\n');
    expect(hints).toContain('"op":"create","collection":"tasks","value"');
    expect(hints).toContain('Action steps: query(collection,where)');
    expect(hints).toContain('"owner" is never a role');
  });

  it("lists a record type's real fields, and the list hooks' shapes", () => {
    const hints = buildFixHints(
      "src/pages/Quotes.tsx:76:77: Property 'phone' does not exist on type 'QuoteRequests'.\nsrc/sections/QuoteForm.tsx:38:7: Object literal may only specify known properties, and 'email' does not exist in type 'RecordInput<\"quote_requests\">'.\nsrc/sections/Menu.tsx:12:11: Property 'records' does not exist on type 'Menu[]'.",
      files,
    ).join('\n');
    expect(hints).toContain(
      'QuoteRequests is a record of "quote_requests", whose fields are id, createdAt, updatedAt (built in), name (app/schema.json). phone and email aren\'t one',
    );
    expect(hints).toContain('returns {records,loading,error');
  });

  it('says where a hook comes from, and to write a page with its site.json entry', () => {
    const hints = buildFixHints(
      "src/pages/Quotes.tsx:34:38: Cannot find name 'useMutation'.\nsite.json: Page /quotes points to src/pages/Quotes.tsx, which doesn't exist",
      files,
    ).join('\n');
    expect(hints).toContain("import { useMutation } from '@orngpages/site-kit';");
    expect(hints).toContain(
      'Write src/pages/Quotes.tsx in the same write_files call that adds /quotes',
    );
  });

  // BUILDER-ENHANCEMENTS J1: the dating test (2026-11-09) was told to add createdAt to app/schema.json, and the fixer
  // took it out again, four times. Every "add the field" a hint gives must survive the fixer.
  it('never gives advice the autofix undoes', () => {
    const names = [
      'createdAt',
      'updatedAt',
      'id',
      'createdBy',
      'deletedAt',
      'position',
      'collection',
      'sample',
      'created_at',
      'updated_at',
      '_id',
      'sentAt',
      'text',
      'photos',
    ];
    const added: string[] = [];
    for (const name of names) {
      const described = `src/pages/Chat.tsx:63:34: Property '${name}' does not exist on type 'QuoteRequests'.`;
      const hints = buildFixHints(described, files).join('\n');
      expect(hints).toContain(name);
      const advisesAdding = new RegExp(`\\b${name} isn't one: use these, or add the field`).test(
        hints,
      );
      if (!advisesAdding) continue;
      added.push(name);
      const schema = JSON.parse(files.get('app/schema.json')!);
      schema.collections.quote_requests.fields[name] = { type: 'text' };
      const after = new Map([['app/schema.json', JSON.stringify(schema)]]);
      fixJsonFiles(after, ['app/schema.json']);
      // The hint says to add it, and the fixer keeps it.
      expect(
        Object.keys(JSON.parse(after.get('app/schema.json')!).collections.quote_requests.fields),
      ).toContain(name);
    }
    expect(added).toEqual(['sentAt', 'text', 'photos']);
    const builtIn = buildFixHints(
      "src/pages/Chat.tsx:63:34: Property 'createdAt' does not exist on type 'QuoteRequests'.",
      files,
    ).join('\n');
    expect(builtIn).not.toContain('add the field');
    expect(builtIn).toContain('built in');
    expect(
      buildFixHints(
        "src/pages/Chat.tsx:63:34: Property 'createdBy' does not exist on type 'QuoteRequests'.",
        files,
      ).join('\n'),
    ).toContain('"access": "members"');
  });
});
