import { createHash } from 'node:crypto';
import { AUDIENCES, type Audience, type TableAccess } from '@repo/shared/backend';
import { z } from 'zod';
import { as, kindOf, list, nameOf, parseSql, walk } from './sql-ast';
import { asksWho, bare, callOf, columnOf, opennessOf } from './policy-access';

/**
 * EXTERNAL-BACKEND-PLAN EB4: what is in an owner's database, read from Postgres' own catalog: tables, columns, access
 * rules, rights, functions, buckets. One read-only statement, no data. It's the truth, whoever changed the database.
 */

const RightSchema = z.enum(['select', 'insert', 'update', 'delete']);
export type Right = z.infer<typeof RightSchema>;

const TableSchema = z.object({
  schema: z.string(),
  name: z.string(),
  kind: z.enum(['table', 'view', 'materialized', 'foreign']),
  /** Row level security is on. */
  rls: z.boolean(),
  /** A view that reads with its visitor's rights. */
  invoker: z.boolean(),
  /** It belongs to an extension, not to the app. */
  extension: z.boolean(),
  /** An estimate; -1 when Postgres hasn't counted yet. */
  rows: z.number(),
  columns: z.array(
    z.object({ name: z.string(), type: z.string(), required: z.boolean(), key: z.boolean() }),
  ),
  anon: z.array(RightSchema),
  authenticated: z.array(RightSchema),
});
export type CatalogTable = z.infer<typeof TableSchema>;

const PolicySchema = z.object({
  schema: z.string(),
  table: z.string(),
  name: z.string(),
  permissive: z.boolean(),
  roles: z.array(z.string()),
  command: z.enum(['all', 'select', 'insert', 'update', 'delete']),
  using: z.string().nullable(),
  check: z.string().nullable(),
});
export type CatalogPolicy = z.infer<typeof PolicySchema>;

const FunctionSchema = z.object({
  schema: z.string(),
  name: z.string(),
  args: z.string(),
  returns: z.string(),
  /** Runs with full rights (SECURITY DEFINER). */
  definer: z.boolean(),
  /** Can change rows (not STABLE or IMMUTABLE). */
  writes: z.boolean(),
  anon: z.boolean(),
  authenticated: z.boolean(),
});
export type CatalogFunction = z.infer<typeof FunctionSchema>;

const CatalogSchema = z.object({
  tables: z.array(TableSchema),
  policies: z.array(PolicySchema),
  functions: z.array(FunctionSchema),
  triggers: z.array(
    z.object({ schema: z.string(), table: z.string(), name: z.string(), function: z.string() }),
  ),
  buckets: z.array(z.object({ id: z.string(), public: z.boolean() })),
  extensions: z.array(z.string()),
  /** Supabase's migration history exists: it's made by the first change. */
  history: z.boolean().optional(),
});
export type Catalog = z.infer<typeof CatalogSchema>;

const rightsOf = (role: string) => `(
  select coalesce(jsonb_agg(r.name), '[]') from (values ('select'), ('insert'), ('update'), ('delete')) r(name)
  where has_table_privilege('${role}', c.oid, r.name)
     or (r.name <> 'delete' and has_any_column_privilege('${role}', c.oid, r.name)))`;

const FROM_EXTENSION = (catalog: string, oid: string) =>
  `exists (select 1 from pg_depend d where d.classid = '${catalog}'::regclass and d.objid = ${oid} and d.deptype = 'e')`;

/** One row, one column (`catalog`). */
export const CATALOG_SQL = `select jsonb_build_object(
  'tables', (select coalesce(jsonb_agg(jsonb_build_object(
      'schema', n.nspname, 'name', c.relname,
      'kind', case c.relkind when 'v' then 'view' when 'm' then 'materialized' when 'f' then 'foreign' else 'table' end,
      'rls', c.relrowsecurity,
      'invoker', coalesce((select bool_or(o.option_value in ('true', 'on', '1', 'yes')) from pg_options_to_table(c.reloptions) o where o.option_name = 'security_invoker'), false),
      'extension', ${FROM_EXTENSION('pg_class', 'c.oid')},
      'rows', c.reltuples::bigint,
      'columns', (select coalesce(jsonb_agg(jsonb_build_object(
          'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
          'required', a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '',
          'key', exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary and a.attnum = any(i.indkey))
        ) order by a.attnum), '[]') from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
      'anon', ${rightsOf('anon')},
      'authenticated', ${rightsOf('authenticated')}
    ) order by n.nspname desc, c.relname), '[]')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')),
  'policies', (select coalesce(jsonb_agg(jsonb_build_object(
      'schema', p.schemaname, 'table', p.tablename, 'name', p.policyname, 'permissive', p.permissive = 'PERMISSIVE',
      'roles', to_jsonb(p.roles::text[]), 'command', lower(p.cmd), 'using', p.qual, 'check', p.with_check
    ) order by p.schemaname, p.tablename, p.policyname), '[]')
    from pg_policies p where p.schemaname in ('public', 'private') or (p.schemaname = 'storage' and p.tablename = 'objects')),
  'functions', (select coalesce(jsonb_agg(jsonb_build_object(
      'schema', n.nspname, 'name', f.proname, 'args', pg_get_function_identity_arguments(f.oid),
      'returns', pg_get_function_result(f.oid), 'definer', f.prosecdef, 'writes', f.provolatile = 'v',
      'anon', has_schema_privilege('anon', n.oid, 'usage') and has_function_privilege('anon', f.oid, 'execute'),
      'authenticated', has_schema_privilege('authenticated', n.oid, 'usage') and has_function_privilege('authenticated', f.oid, 'execute')
    ) order by n.nspname, f.proname), '[]')
    from pg_proc f join pg_namespace n on n.oid = f.pronamespace
    where n.nspname in ('public', 'private') and f.prokind = 'f' and not ${FROM_EXTENSION('pg_proc', 'f.oid')}),
  'triggers', (select coalesce(jsonb_agg(jsonb_build_object(
      'schema', n.nspname, 'table', c.relname, 'name', t.tgname, 'function', t.tgfoid::regproc::text
    ) order by c.relname, t.tgname), '[]')
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where not t.tgisinternal and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = 'users'))),
  'buckets', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'public', coalesce(b.public, false)) order by b.id), '[]') from storage.buckets b),
  'extensions', (select coalesce(jsonb_agg(e.extname order by e.extname), '[]') from pg_extension e),
  'history', to_regclass('supabase_migrations.schema_migrations') is not null
) as catalog`;

export function parseCatalog(rows: Record<string, unknown>[]): Catalog {
  return CatalogSchema.parse(rows[0]?.catalog);
}

/** The app's functions that can write, for the check of a change that calls one. */
export function writingFunctions(catalog: Catalog): string[] {
  return catalog.functions.filter((row) => row.writes).map((row) => `${row.schema}.${row.name}`);
}

/** The app's functions visitors could call that skip the access rules. */
export function fullRightsFunctions(catalog: Catalog): string[] {
  return catalog.functions
    .filter((row) => row.definer && row.schema === 'public' && row.returns !== 'trigger')
    .map((row) => `${row.schema}.${row.name}`);
}

/**
 * What these tables were when the owner was asked: their columns, rules and rights. A yes counts while it's the same.
 * Tables that don't exist yet, or no longer do, are part of it.
 */
export function fingerprint(catalog: Catalog, tables: string[]): string {
  const facts = [...new Set(tables)].toSorted().map((full) => {
    const table = catalog.tables.find((row) => `${row.schema}.${row.name}` === full);
    return [
      full,
      table ? { ...table, rows: undefined } : null,
      catalog.policies.filter((row) => `${row.schema}.${row.table}` === full),
    ];
  });
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
}

// --- Who can see what -------------------------------------------------------------------------------------------------

async function audienceOf(
  policy: CatalogPolicy,
  command: Right,
  own: ReadonlySet<string>,
): Promise<Audience> {
  const strangers = policy.roles.includes('public') || policy.roles.includes('anon');
  if (!strangers && !policy.roles.includes('authenticated')) return 'nobody';
  const source = command === 'insert' ? (policy.check ?? policy.using) : policy.using;
  if (source === null) return strangers ? 'anyone' : 'signed-in';
  const parsed = await parseSql(`select ${source}`);
  // Postgres wrote it, so this doesn't happen; if it does, say the most it could mean.
  if (!parsed.ok) return strangers ? 'anyone' : 'signed-in';
  const [target] = list(parsed.statements[0]?.node.targetList);
  const expression = as(target, 'ResTarget').val;
  const openness = opennessOf(expression);
  if (openness === 'everyone') return strangers ? 'anyone' : 'signed-in';
  if (openness === 'signed-in') return 'signed-in';
  if (isOwnRow(expression)) return 'own';
  return strangers && !asksWho(expression, own) ? 'some-anyone' : 'some';
}

/** Only rows holding the visitor's own id: `(select auth.uid()) = user_id`, and nothing that adds to it. */
function isOwnRow(expression: unknown): boolean {
  const found = kindOf(expression);
  if (found?.kind === 'BoolExpr' && found.node.boolop === 'AND_EXPR') {
    return list(found.node.args).some(isOwnRow);
  }
  if (found?.kind !== 'A_Expr' || nameOf(found.node.name).name !== '=') return false;
  const sides = [found.node.lexpr, found.node.rexpr].map(bare);
  return (
    sides.some((side) => callOf(side) === 'uid') &&
    sides.some((side) => columnOf(side) !== null || kindOf(side)?.kind === 'A_Indirection')
  );
}

async function accessFor(
  policies: CatalogPolicy[],
  own: ReadonlySet<string>,
  rights: { anon: Right[]; authenticated: Right[] },
  rls: boolean,
  command: Right,
): Promise<Audience> {
  const strangers = rights.anon.includes(command);
  const visitors = rights.authenticated.includes(command);
  if (!strangers && !visitors) return 'nobody';
  if (!rls) return strangers ? 'anyone' : 'signed-in';
  // A rule for a role without the right on the table lets nobody in.
  const reaches = ({ roles }: CatalogPolicy) =>
    roles.includes('public') ||
    (strangers && roles.includes('anon')) ||
    (visitors && roles.includes('authenticated'));
  const found = await Promise.all(
    policies
      .filter((row) => row.permissive && (row.command === 'all' || row.command === command))
      .filter(reaches)
      .map((row) => audienceOf(row, command, own)),
  );
  const widest =
    found.toSorted((a, b) => AUDIENCES.indexOf(a) - AUDIENCES.indexOf(b))[0] ?? 'nobody';
  if (strangers) return widest;
  // Strangers have no right on the table, whatever the rule says.
  if (widest === 'anyone') return 'signed-in';
  return widest === 'some-anyone' ? 'some' : widest;
}

/** Who can read, add, change and remove, for each of the app's tables. */
export function tableAccess(catalog: Catalog): Promise<TableAccess[]> {
  const own = new Set(
    catalog.functions.filter((row) => row.schema === 'public').map((row) => row.name),
  );
  return Promise.all(
    catalog.tables
      .filter((table) => table.schema === 'public' && !table.extension)
      .map(async (table) => {
        const policies = catalog.policies.filter(
          (row) => row.schema === 'public' && row.table === table.name,
        );
        // A view reads with its visitor's rights, or with its owner's: then the rights alone decide.
        const viewed = table.kind === 'view' && table.invoker;
        const access = (command: Right) =>
          viewed
            ? Promise.resolve<Audience>(
                table.anon.includes(command) || table.authenticated.includes(command)
                  ? 'some'
                  : 'nobody',
              )
            : accessFor(policies, own, table, table.kind === 'table' && table.rls, command);
        const [read, add, change, remove] = await Promise.all([
          access('select'),
          access('insert'),
          access('update'),
          access('delete'),
        ]);
        return { table: table.name, read, add, change, remove };
      }),
  );
}

// --- What's wrong -----------------------------------------------------------------------------------------------------

export interface CatalogProblem {
  /** The same problem keeps its key, so it's told once. */
  key: string;
  /** An open table stops publishing; the rest is said. */
  blocks: boolean;
  message: string;
}

const reachable = (table: CatalogTable) =>
  table.schema === 'public' &&
  !table.extension &&
  (table.anon.length > 0 || table.authenticated.length > 0);

/** Tables open to every visitor because nothing checks their rows. Names, `public` left out. */
export function openTables(catalog: Catalog): string[] {
  return catalog.tables
    .filter(
      (table) =>
        reachable(table) &&
        (table.kind === 'table' ? !table.rls : table.kind === 'view' ? !table.invoker : true),
    )
    .map((table) => table.name);
}

export async function catalogProblems(catalog: Catalog): Promise<CatalogProblem[]> {
  const problems: CatalogProblem[] = openTables(catalog).map((name) => {
    const kind = catalog.tables.find((row) => row.schema === 'public' && row.name === name)!.kind;
    return {
      key: `open:${name}`,
      blocks: true,
      message:
        kind === 'table'
          ? `The table ${name} has no access rules, so anyone could read it, and maybe change it.`
          : `The ${kind === 'foreign' ? 'foreign table' : 'view'} ${name} skips the access rules of the tables behind it.`,
    };
  });
  const open = new Set(openTables(catalog));
  for (const row of await tableAccess(catalog)) {
    if (open.has(row.table)) continue;
    const doing = [
      ...(row.change === 'anyone' ? ['change'] : []),
      ...(row.remove === 'anyone' ? ['delete'] : []),
    ];
    if (doing.length > 0)
      problems.push({
        key: `strangers:${row.table}`,
        blocks: false,
        message: `Anyone, signed in or not, can ${doing.join(' and ')} rows in ${row.table}.`,
      });
  }
  for (const policy of catalog.policies) {
    // eslint-disable-next-line no-await-in-loop -- pure work
    if (await trustsEditableData(policy))
      problems.push({
        key: `metadata:${policy.table}`,
        blocks: false,
        message: `The rule “${policy.name}” on ${policy.table} trusts something visitors can change about themselves.`,
      });
  }
  return problems;
}

async function trustsEditableData(policy: CatalogPolicy): Promise<boolean> {
  let found = false;
  for (const source of [policy.using, policy.check]) {
    if (!source?.includes('user_meta')) continue;
    // eslint-disable-next-line no-await-in-loop -- two at most
    const parsed = await parseSql(`select ${source}`);
    if (!parsed.ok) continue;
    walk(parsed.statements[0]?.node, (kind, node) => {
      const value = kind === 'A_Const' ? (node.sval as { sval?: string } | undefined)?.sval : '';
      if (value === 'user_metadata' || value === 'raw_user_meta_data') found = true;
    });
  }
  return found;
}
