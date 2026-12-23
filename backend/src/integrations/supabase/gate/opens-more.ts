import { AUDIENCES, type Audience, type TableAccess } from '@repo/shared/backend';
import { type Catalog, type Right, tableAccess } from './catalog';
import { ANY_BUCKET, type BrowserGrant, type Risk } from './check-change';

/**
 * EXTERNAL-BACKEND-PLAN EB6.11: whether a change opens what's in the database now to more people than before. Adding
 * rows shows nobody what's there, and the same rule written again opens nothing new.
 */

const COLUMN = {
  select: 'read',
  insert: 'add',
  update: 'change',
  delete: 'remove',
} as const satisfies Record<Right, keyof TableAccess>;

/** The widest first. */
const width = (audience: Audience) => -AUDIENCES.indexOf(audience);

const audienceNow = (access: readonly TableAccess[], table: string, right: Right): Audience =>
  access.find((row) => `public.${row.table}` === table)?.[COLUMN[right]] ?? 'nobody';

export function opensMore(
  catalog: Catalog,
  access: readonly TableAccess[],
  { table, bucket, opens }: Risk,
): boolean {
  const rights = opens?.rights.filter((right) => right !== 'insert') ?? [];
  // Not said how much: as much as there is.
  if (!opens) return true;
  if (rights.length === 0) return false;
  if (table)
    return rights.some((right) => width(opens.to) > width(audienceNow(access, table, right)));
  const known = catalog.buckets.find((row) => row.id === bucket);
  return !(known?.public && rights.every((right) => right === 'select'));
}

const DOING: Partial<Record<Right, string>> = {
  select: 'see all rows',
  update: 'change rows',
  delete: 'delete rows',
};

/** Restrictive rules hold the others back, so taking one away opens rows. */
export function openedByDrops(
  catalog: Catalog,
  dropped: readonly { table: string; name: string }[],
): Risk[] {
  return dropped.flatMap(({ table, name }): Risk[] => {
    const rule = catalog.policies.find(
      (row) => `${row.schema}.${row.table}` === table && row.name === name,
    );
    if (!rule || rule.permissive) return [];
    const files = table === 'storage.objects';
    return [
      {
        kind: 'open',
        message: `Takes away the rule “${name}”, which limits who reaches ${files ? 'files' : `rows in ${rule.table}`}.`,
        ...(files ? { bucket: ANY_BUCKET } : { table }),
      },
    ];
  });
}

/** A right on its own opens rows when a rule that lets everyone in was already there. */
export async function openedByGrants(
  catalog: Catalog,
  access: readonly TableAccess[],
  grants: readonly BrowserGrant[],
): Promise<Risk[]> {
  if (grants.length === 0) return [];
  const after = await tableAccess({
    ...catalog,
    tables: catalog.tables.map((table) => {
      const given = (role: BrowserGrant['role']) => [
        ...new Set([
          ...table[role],
          ...grants
            .filter(
              (grant) => grant.role === role && grant.table === `${table.schema}.${table.name}`,
            )
            .flatMap((grant) => grant.rights),
        ]),
      ];
      return { ...table, anon: given('anon'), authenticated: given('authenticated') };
    }),
  });
  return after.flatMap((row) =>
    (['select', 'update', 'delete'] as const).flatMap((right): Risk[] => {
      const to = row[COLUMN[right]];
      const table = `public.${row.table}`;
      if (to !== 'anyone' && to !== 'signed-in') return [];
      if (width(to) <= width(audienceNow(access, table, right))) return [];
      return [
        {
          kind: 'open',
          message: `${to === 'anyone' ? 'Anyone, signed in or not,' : 'Every signed-in visitor'} can ${DOING[right]} in ${row.table}.`,
          table,
          opens: { rights: [right], to },
        },
      ];
    }),
  );
}
