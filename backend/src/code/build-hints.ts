import { BUILT_IN_FIELDS, SYSTEM_FIELDS } from '@repo/shared/app';
import { AI_REFERENCE, RUNTIME_REFERENCE } from './app-reference';
import { lenientJson } from './json-fixes';

/** J1: names the schema can't hold (the fixer takes them out), so a hint never says to add them. */
const NOT_DECLARABLE = new Set<string>([...SYSTEM_FIELDS, 'created_at', 'updated_at', '_id']);

/** What `@orngpages/site-kit` exports as hooks (a missing import reads "Cannot find name"). */
const KIT_HOOKS = [
  'useAction',
  'useAI',
  'useAuth',
  'useLiveQuery',
  'useMutation',
  'usePages',
  'useQuery',
  'useRecord',
  'useRecords',
  'useRelated',
  'useRouteParams',
  'useSignInScreen',
  'useSignInShowing',
  'useSite',
  'useUpload',
];

const reference = (prefix: string): string[] =>
  RUNTIME_REFERENCE.filter((line) => line.startsWith(prefix));

/** `quote_requests` → `QuoteRequests`, the interface name the build's errors use (`appTypesDeclaration`). */
const typeName = (collection: string) =>
  collection
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

/** The public fields of each collection in app/schema.json, by interface name. */
function collectionFields(
  files: ReadonlyMap<string, string>,
): Map<string, { collection: string; fields: string[] }> {
  const parsed = lenientJson(files.get('app/schema.json') ?? '')?.value as
    { collections?: Record<string, { fields?: Record<string, { hidden?: boolean }> }> } | undefined;
  return new Map(
    Object.entries(parsed?.collections ?? {}).map(([collection, definition]) => [
      typeName(collection),
      {
        collection,
        fields: Object.entries(definition.fields ?? {})
          .filter(([, field]) => !field.hidden)
          .map(([name]) => name),
      },
    ]),
  );
}

/**
 * BUILDER-QUALITY-PLAN BQ9 (2026-10-18 benchmark: 23 of 37 writes refused, nine of them one action step tried with a
 * different made-up key each time): a refused build gets the right shape of what it got wrong, as `kitUsageHints`
 * does for kit components. A website project's prompt has only the short backend reference, so this is often the
 * first time the model sees the format.
 */
export function buildFixHints(described: string, files: ReadonlyMap<string, string>): string[] {
  const hints: string[] = [];
  if (described.includes('app/actions.json')) {
    hints.push(...reference('app/actions.json:'), ...reference('Action steps:'));
  }
  if (described.includes('app/ai.json') || described.includes('useAI')) {
    hints.push(...AI_REFERENCE);
  }
  if (described.includes('app/auth.json')) {
    hints.push(
      ...reference('app/auth.json:'),
      '"owner" is never a role (the site\'s owner always has every right); `previewSignIn` is "instant" or "email".',
    );
  }
  const collections = collectionFields(files);
  const missing = new Map<string, Set<string>>();
  for (const [, field, type] of described.matchAll(
    /Property '(\w+)' does not exist on type '(\w+)'/g,
  )) {
    if (collections.has(type!)) {
      missing.set(type!, (missing.get(type!) ?? new Set()).add(field!));
    }
  }
  // Creating or updating a record with a field its collection doesn't have.
  for (const [, field, collection] of described.matchAll(
    /'(\w+)' does not exist in type 'Record(?:Input|Of)<"(\w+)">'/g,
  )) {
    const type = typeName(collection!);
    if (collections.has(type)) {
      missing.set(type, (missing.get(type) ?? new Set()).add(field!));
    }
  }
  for (const [type, all] of missing) {
    const known = collections.get(type)!;
    const fields = [...all].filter((field) => !NOT_DECLARABLE.has(field) && field !== 'createdBy');
    const fieldList = `id, createdAt, updatedAt (built in), ${known.fields.join(', ') || 'none declared yet'}`;
    if (fields.length > 0) {
      hints.push(
        `${type} is a record of "${known.collection}", whose fields are ${fieldList} (app/schema.json). ${fields.join(' and ')} ${fields.length > 1 ? "aren't" : "isn't"} one: use these, or add the field to app/schema.json in this same write.`,
      );
    }
    // BUILDER-ENHANCEMENTS J1: the dating test resent the same "add createdAt" fix four times; the fixer removes it.
    if (all.has('createdBy')) {
      hints.push(
        `createdBy (the user id of whoever added a ${type} record) is built in, but pages only get it when signed-in people alone can read "${known.collection}" ("access": "members", "own" or "participants:…" in app/schema.json). Use that access, or keep the person in a text field of its own set to user.id.`,
      );
    }
    const reserved = [...all].filter((field) => NOT_DECLARABLE.has(field));
    if (reserved.length > 0) {
      hints.push(
        `${reserved.join(' and ')} can't be declared in app/schema.json (the fixer takes ${reserved.length > 1 ? 'them' : 'it'} out). Every record has ${BUILT_IN_FIELDS.filter((field) => field !== 'createdBy').join(', ')} built in; ${type} records have ${fieldList}. Read one of those, or use a field with another name.`,
      );
    }
  }
  if (
    /Property '(?:records|loading|error|hasMore|data|items|isLoading)' does not exist on type '\w+\[\]'/.test(
      described,
    )
  ) {
    hints.push(
      "useQuery('menu') returns the records themselves (an array, ready at once). The list with loading and paging is useRecords:",
      ...reference('useRecords('),
    );
  }
  const unimported = [
    ...new Set([...described.matchAll(/Cannot find name '(use\w+)'/g)].map((match) => match[1]!)),
  ];
  for (const hook of unimported) {
    hints.push(
      KIT_HOOKS.includes(hook)
        ? `${hook} comes from the kit: \`import { ${hook} } from '@orngpages/site-kit';\`.`
        : `There is no ${hook}. The kit's hooks are ${KIT_HOOKS.join(', ')}; React's are imported from 'react'.`,
    );
  }
  // The third run (2026-10-18): a members-only list of meetings, written as an owner's content collection.
  if (described.includes("needs visitor accounts, which this site doesn't have yet")) {
    hints.push(
      'Rules about who is signed in (auth, signedIn, role(), data.field) only work on a "kind": "user-data" collection, the records visitors create. A collection the owner fills ("kind": "content") is read by everyone or by no one: its list and view rules are true, false or about its own fields (active == true). Show members-only content behind sign-in on the page instead.',
    );
  }
  // A rule on a hidden owner field (the 2026-10-18 dating runs): what to write instead.
  for (const field of new Set(
    [...described.matchAll(/Rules can't use "(\w+)": it's hidden or personal/g)].map(
      (match) => match[1]!,
    ),
  )) {
    hints.push(
      `A rule can't read a hidden or personal field like ${field}. For "only the person who added it", use the built-in createdBy instead (createdBy == auth.id, or "access": "own"), which the platform sets itself; or take "hidden" off ${field} if visitors may see it.`,
    );
  }
  for (const [, page, file] of described.matchAll(
    /Page (\S+) points to (\S+), which doesn't exist/g,
  )) {
    hints.push(
      `Write ${file} in the same write_files call that adds ${page} to site.json: site.json may only list pages whose files exist.`,
    );
  }
  return hints;
}
