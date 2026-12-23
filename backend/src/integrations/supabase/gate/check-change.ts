import {
  as,
  type Fields,
  fields,
  kindOf,
  list,
  type Name,
  nameOf,
  parsePlpgsql,
  parseSql,
  type Statement,
  tableOf,
  text,
  walk,
} from './sql-ast';
import type { Right } from './catalog';
import { asksWho, columnOf, constantFor, opennessOf } from './policy-access';

/**
 * EXTERNAL-BACKEND-PLAN EB4.1: what a database change may do, decided before it runs, from what it says. Pure: no
 * network, no database. Everything not allowed by name is refused, so a statement we never thought of doesn't run.
 *
 * It can't tell whether an access rule is right, only that there is one and who it plainly lets in. The check that runs
 * inside the change (`open-tables-check.ts`), the one before publishing and the daily one look at the result.
 */

export type RiskKind = 'data-loss' | 'open' | 'full-rights';

/**
 * Something the owner should know. `message` is a sentence they read. Whether they are asked first depends on what is in
 * the database now (`at-stake.ts`, EB6.11).
 */
export interface Risk {
  kind: RiskKind;
  message: string;
  /** The table it's about (`public.bookings`): a yes stops counting once that changed, and lost rows are counted. */
  table?: string;
  /** The bucket whose files it opens; `ANY_BUCKET` when the rule names none. */
  bucket?: string;
  /** What it opens, and to whom. */
  opens?: { rights: Right[]; to: 'anyone' | 'signed-in' };
}

export const ANY_BUCKET = '*';

/** Rights on a table a change gives browsers: with a rule that's already there, they can open its rows. */
export interface BrowserGrant {
  table: string;
  role: 'anon' | 'authenticated';
  rights: Right[];
}

export interface ChangeCheck {
  /** Why it can't run, each with what to write instead. For the AI that wrote it. */
  refusals: string[];
  risks: Risk[];
  /** New tables in `public`. */
  createdTables: string[];
  grants: BrowserGrant[];
  /** Rules it takes away: one that limits the others opens rows. */
  droppedPolicies: { table: string; name: string }[];
  /** A table or column gets another name: then a name says nothing about which rows are behind it. */
  renames: boolean;
}

export interface ChangeContext {
  /** The project's own functions that can write (`public.tidy`), from the catalog. */
  writingFunctions?: Iterable<string>;
  /** The project's own functions with full rights, from the catalog: opening one later needs its whole text. */
  fullRightsFunctions?: Iterable<string>;
}

export const MAX_SQL_LENGTH = 100_000;
const MAX_STATEMENTS = 300;

/** Where a change may work. `private` is the one place for helpers browsers can't reach. */
const OWN_SCHEMAS = new Set(['', 'public', 'private']);
const BROWSER_ROLES = new Set(['anon', 'authenticated']);
const GRANTEES = new Set(['anon', 'authenticated', 'service_role']);
const TABLE_RIGHTS = new Set(['select', 'insert', 'update', 'delete']);
const AUTH_FUNCTIONS = new Set(['uid', 'jwt', 'role', 'email']);
const STORAGE_FUNCTIONS = new Set(['foldername', 'filename', 'extension']);
const EXTENSIONS = new Set([
  'btree_gin',
  'btree_gist',
  'citext',
  'fuzzystrmatch',
  'hstore',
  'ltree',
  'moddatetime',
  'pg_cron',
  'pg_net',
  'pg_trgm',
  'pgcrypto',
  'postgis',
  'unaccent',
  'uuid-ossp',
  'vector',
]);
/** Functions that reach out of the database, read the server's files, stop others' work or run text as SQL. */
export const BLOCKED_FUNCTION_RE =
  /^(?:ts_stat|ts_rewrite|pg_(?:read|ls|stat_file|write|terminate|cancel|reload|rotate|logical|create|drop|switch|promote|advisory|sleep|file|current_logfile|stat_get_activity)|lo_|lowrite|loread|dblink|query_to_|table_to_|schema_to_|database_to_|cursor_to_|set_config|txid|setseed|currval_oid)/;

const TABLE_COMMANDS = new Set([
  'AT_AddColumn',
  'AT_AddColumnToView',
  'AT_ColumnDefault',
  'AT_CookedColumnDefault',
  'AT_DropNotNull',
  'AT_SetNotNull',
  'AT_SetExpression',
  'AT_DropExpression',
  'AT_SetStatistics',
  'AT_AddIndex',
  'AT_AddConstraint',
  'AT_AlterConstraint',
  'AT_ValidateConstraint',
  'AT_DropConstraint',
  'AT_AddIdentity',
  'AT_SetIdentity',
  'AT_DropIdentity',
  'AT_EnableRowSecurity',
  'AT_ForceRowSecurity',
  'AT_NoForceRowSecurity',
  'AT_ReplicaIdentity',
  'AT_SetRelOptions',
  'AT_ReplaceRelOptions',
]);

const full = ({ schema, name }: Name) => `${schema || 'public'}.${name}`;
const shown = ({ schema, name }: Name) =>
  schema === '' || schema === 'public' ? name : `${schema}.${name}`;
const isPublic = ({ schema }: Name) => schema === '' || schema === 'public';
const isTable = (table: Name, schema: string, name: string) =>
  table.schema === schema && table.name === name;

/** What a new table needs, ready to paste. */
function accessLines(table: string): string {
  return `alter table ${table} enable row level security;
grant select, insert, update, delete on ${table} to authenticated;
create policy "Visitors manage their own rows" on ${table} for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);`;
}

class Collector {
  readonly refusals: string[] = [];
  readonly risks: Risk[] = [];
  readonly created = new Set<string>();
  /**
   * Tables and columns this same change made by now: nothing in them can be lost. In order, since a table dropped and
   * then made again was somebody's.
   */
  readonly fresh = new Set<string>();
  readonly addedColumns = new Set<string>();
  readonly rls = new Set<string>();
  readonly policies = new Set<string>();
  readonly grants = new Map<string, Set<string>>();
  readonly browserGrants: BrowserGrant[] = [];
  readonly droppedPolicies: { table: string; name: string }[] = [];
  renames = false;
  /** Who may no longer call a function, and who may, by its name and argument types. */
  readonly revokedFunctions = new Map<string, Set<string>>();
  readonly grantedFunctions = new Map<string, Set<string>>();
  readonly createdFunctions = new Set<string>();
  /** Functions that can write: a statement calling one does what it does. */
  readonly writing: Set<string>;
  readonly knownFullRights: Set<string>;
  readonly fullRights: {
    name: string;
    key: string;
    kind: 'trigger' | 'private' | 'callable';
    asksWho: boolean;
  }[] = [];

  constructor({ writingFunctions = [], fullRightsFunctions = [] }: ChangeContext) {
    this.writing = new Set(writingFunctions);
    this.knownFullRights = new Set(fullRightsFunctions);
  }

  refuse(message: string): void {
    if (!this.refusals.includes(message)) this.refusals.push(message);
  }

  risk(risk: Risk): void {
    if (
      !this.risks.some(({ message, bucket }) => message === risk.message && bucket === risk.bucket)
    )
      this.risks.push(risk);
  }
}

export async function checkDatabaseChange(
  sql: string,
  context: ChangeContext = {},
): Promise<ChangeCheck> {
  const out = new Collector(context);
  if (sql.length > MAX_SQL_LENGTH) {
    out.refuse(
      `A change is at most ${MAX_SQL_LENGTH.toLocaleString('en')} characters. Split it into smaller ones.`,
    );
    return result(out);
  }
  const parsed = await parseSql(sql);
  if (!parsed.ok) {
    out.refuse(
      `This isn't valid Postgres SQL${parsed.line ? ` (line ${parsed.line})` : ''}: ${parsed.message}.`,
    );
    return result(out);
  }
  if (parsed.statements.length === 0) out.refuse('There is no SQL in this change.');
  if (parsed.statements.length > MAX_STATEMENTS)
    out.refuse(`A change has at most ${MAX_STATEMENTS} statements. Split it into smaller ones.`);
  // First what it makes and closes, so the order of its statements doesn't matter to the rest.
  for (const statement of parsed.statements) survey(statement, out);
  for (const statement of parsed.statements) {
    // eslint-disable-next-line no-await-in-loop -- in order, and pure work
    await checkStatement(statement, out);
  }
  checkNewTables(out);
  checkFullRights(out);
  return result(out);
}

const result = (out: Collector): ChangeCheck => ({
  refusals: out.refusals,
  risks: out.risks,
  createdTables: [...out.created]
    .filter((table) => table.startsWith('public.'))
    .map((table) => table.slice('public.'.length)),
  grants: out.browserGrants,
  droppedPolicies: out.droppedPolicies,
  renames: out.renames,
});

const typesOf = (types: unknown[]) =>
  types
    .map((raw) => {
      const type = fields(kindOf(raw)?.kind === 'TypeName' ? as(raw, 'TypeName') : raw);
      return `${nameOf(type.names).name}${list(type.arrayBounds).length > 0 ? '[]' : ''}`;
    })
    .join(',');

/** A function by its name and argument types: two with one name are two functions. */
function createdKey(node: Fields): string {
  const inputs = list(node.parameters)
    .map((raw) => as(raw, 'FunctionParameter'))
    .filter(({ mode }) => mode !== 'FUNC_PARAM_OUT' && mode !== 'FUNC_PARAM_TABLE');
  return `${full(nameOf(node.funcname))}(${typesOf(inputs.map((input) => input.argType))})`;
}

/** The same for a function a grant names. Without its types, Postgres takes it only when there is one. */
function namedKey(object: Fields): string {
  const name = full(nameOf(object.objname));
  return object.args_unspecified === true ? name : `${name}(${typesOf(list(object.objargs))})`;
}

const rolesFor = (known: Map<string, Set<string>>, key: string) => [
  ...(known.get(key) ?? []),
  ...(known.get(key.slice(0, key.indexOf('('))) ?? []),
];

function survey({ kind, node }: Statement, out: Collector): void {
  if (kind === 'CreateStmt') out.created.add(full(tableOf(node.relation)));
  if (kind === 'RenameStmt' && ['OBJECT_TABLE', 'OBJECT_COLUMN'].includes(text(node.renameType)))
    out.renames = true;
  if (kind === 'AlterTableStmt') {
    const table = full(tableOf(node.relation));
    for (const raw of list(node.cmds)) {
      const command = as(raw, 'AlterTableCmd');
      if (command.subtype === 'AT_EnableRowSecurity') out.rls.add(table);
    }
  }
  if (kind === 'CreateFunctionStmt') {
    out.createdFunctions.add(full(nameOf(node.funcname)));
    // Rights taken before it's made say nothing about it: dropped and made again, it's open again.
    out.revokedFunctions.delete(createdKey(node));
    out.revokedFunctions.delete(full(nameOf(node.funcname)));
    const volatility = list(node.options)
      .map((raw) => as(raw, 'DefElem'))
      .find((option) => option.defname === 'volatility');
    const word = text(as(volatility?.arg, 'String').sval);
    if (word !== 'stable' && word !== 'immutable') out.writing.add(full(nameOf(node.funcname)));
  }
  if (kind === 'CreatePolicyStmt') out.policies.add(full(tableOf(node.table)));
  if (kind === 'GrantStmt') {
    const roles = list(node.grantees).map((role) => roleName(role));
    if (node.objtype === 'OBJECT_TABLE' && node.is_grant === true) {
      for (const object of list(node.objects)) {
        const table = full(tableOf(object));
        const known = out.grants.get(table) ?? new Set();
        for (const role of roles) known.add(role);
        out.grants.set(table, known);
      }
    }
    if (node.objtype === 'OBJECT_FUNCTION' || node.objtype === 'OBJECT_ROUTINE') {
      const known = node.is_grant === true ? out.grantedFunctions : out.revokedFunctions;
      for (const object of list(node.objects)) {
        const key = namedKey(as(object, 'ObjectWithArgs'));
        known.set(key, new Set([...(known.get(key) ?? []), ...roles]));
      }
    }
  }
}

function roleName(value: unknown): string {
  const role = as(value, 'RoleSpec');
  if (role.roletype === 'ROLESPEC_PUBLIC') return 'public';
  return role.roletype === 'ROLESPEC_CSTRING' ? text(role.rolename) : text(role.roletype);
}

async function checkStatement(statement: Statement, out: Collector): Promise<void> {
  const { kind, node } = statement;
  const check = STATEMENTS[kind];
  if (!check) {
    out.refuse(
      OTHER_STATEMENTS[kind] ?? `This kind of statement isn't allowed: ${head(statement)}`,
    );
    return;
  }
  await check(node, out, statement);
}

const head = ({ text: sql }: Statement) => sql.replaceAll(/\s+/g, ' ').slice(0, 80);

/** Statements with an answer better than "not allowed". */
const OTHER_STATEMENTS: Record<string, string> = {
  DoStmt:
    "DO blocks aren't allowed: nobody can check what they do. Write the statements themselves.",
  TransactionStmt:
    'Leave out BEGIN, COMMIT and ROLLBACK: the whole change already runs as one, or not at all.',
  VariableSetStmt:
    'SET is not allowed in a change. Write the schema in the names (public.bookings) instead.',
  CopyStmt: 'COPY is not allowed. Use insert with values.',
  AlterDefaultPrivilegesStmt:
    'Default rights stay as they are: grant rights on each table by name, so none is opened by accident.',
  CreateRoleStmt: "Roles aren't changed here. Visitors are anon or authenticated.",
  AlterRoleStmt: "Roles aren't changed here. Visitors are anon or authenticated.",
  DropRoleStmt: "Roles aren't changed here. Visitors are anon or authenticated.",
  GrantRoleStmt: "Roles aren't changed here. Visitors are anon or authenticated.",
  AlterOwnerStmt: "Owners of tables and functions aren't changed here.",
  AlterObjectSchemaStmt:
    'Moving something to another schema can open it to browsers. Make it anew in the right schema.',
  AlterFunctionStmt: 'Write the whole function again with create or replace function.',
  RuleStmt: 'Rules are not allowed. Use a trigger or a function.',
  CreateTableAsStmt:
    'Create the table with its columns, access rules and rights first, then insert the rows. A materialized view goes in the private schema.',
  CallStmt: 'CALL is not allowed in a change.',
};

/** What it returns is ignored; a promise is waited for. */
type Check = (node: Fields, out: Collector, statement: Statement) => unknown;

const STATEMENTS: Record<string, Check> = {
  CreateStmt: checkCreateTable,
  AlterTableStmt: checkAlterTable,
  IndexStmt(node, out) {
    requireOwn(tableOf(node.relation), out);
    if (node.concurrent === true)
      out.refuse('Leave out CONCURRENTLY: a change runs as one transaction.');
    checkInside(node, out);
  },
  CreateSeqStmt: (node, out) => requireOwn(tableOf(node.sequence), out),
  AlterSeqStmt: (node, out) => requireOwn(tableOf(node.sequence), out),
  CreateEnumStmt: (node, out) => requireOwn(nameOf(node.typeName), out),
  AlterEnumStmt: (node, out) => requireOwn(nameOf(node.typeName), out),
  CompositeTypeStmt: (node, out) => requireOwn(tableOf(node.typevar), out),
  CreateDomainStmt(node, out) {
    requireOwn(nameOf(node.domainname), out);
    checkInside(node, out);
  },
  ViewStmt: checkView,
  CreateTableAsStmt(node, out) {
    const into = tableOf(fields(fields(node.into).rel));
    if (node.objtype !== 'OBJECT_MATVIEW' || into.schema !== 'private') {
      out.refuse(OTHER_STATEMENTS.CreateTableAsStmt!);
    }
    checkInside(node.query, out);
  },
  RefreshMatViewStmt: (node, out) => requireOwn(tableOf(node.relation), out),
  CreateFunctionStmt: checkFunction,
  CreateTrigStmt(node, out) {
    const table = tableOf(node.relation);
    const onSignUp = isTable(table, 'auth', 'users') && (node.timing ?? 0) === 0;
    if (!onSignUp) requireOwn(table, out);
    requireOwn(nameOf(node.funcname), out);
    checkInside(node.whenClause, out);
  },
  CreatePolicyStmt: checkPolicy,
  AlterPolicyStmt(node, out) {
    if (!node.qual && !node.with_check)
      out.refuse('Write the whole rule again (drop policy, create policy), so it can be checked.');
    checkPolicy(node, out);
  },
  GrantStmt: checkGrant,
  DropStmt: checkDrop,
  TruncateStmt(node, out) {
    for (const raw of list(node.relations)) {
      const table = tableOf(raw);
      if (requireOwn(table, out)) loseRows(`Deletes every row in ${shown(table)}`, table, out);
    }
    if (node.behavior === 'DROP_CASCADE')
      out.refuse(
        'Leave out CASCADE: it also empties tables this change doesn’t name. Name each table to empty.',
      );
  },
  DeleteStmt(node, out) {
    const table = tableOf(node.relation);
    if (isTable(table, 'storage', 'objects') || isTable(table, 'storage', 'buckets')) {
      out.refuse(
        'Files and buckets are deleted in Supabase (Storage) or with the storage client, never in SQL: the files would stay behind.',
      );
    } else if (requireOwn(table, out)) {
      loseRows(
        `Deletes ${node.whereClause ? 'some rows' : 'every row'} in ${shown(table)}`,
        table,
        out,
      );
    }
    checkInside([node.whereClause, node.usingClause, node.withClause], out);
    checkWrites([node.whereClause, node.withClause], out);
  },
  UpdateStmt: checkUpdate,
  InsertStmt: checkInsert,
  SelectStmt: checkSelect,
  CreateExtensionStmt(node, out) {
    const name = text(node.extname);
    if (!EXTENSIONS.has(name))
      out.refuse(
        `The extension ${name} isn't switched on from here. The owner can do it in Supabase, under Database, Extensions.`,
      );
  },
  CreateSchemaStmt(node, out) {
    if (text(node.schemaname) !== 'private' || list(node.schemaElts).length > 0)
      out.refuse(
        'Tables go in public. The only other schema you can make is private, for helper functions browsers never call.',
      );
  },
  CommentStmt(node, out) {
    const name = kindOf(node.object);
    if (name?.kind === 'List') requireOwnParts(name.node.items, node.objtype, out);
  },
  RenameStmt(node, out) {
    if (node.relation) requireOwn(tableOf(node.relation), out);
    else if (node.object) requireOwnParts(as(node.object, 'List').items, node.renameType, out);
  },
  AlterPublicationStmt(node, out) {
    if (text(node.pubname) !== 'supabase_realtime' || node.for_all_tables === true)
      out.refuse('Only supabase_realtime can be changed, table by table, for live updates.');
    for (const raw of list(node.pubobjects)) {
      const object = as(raw, 'PublicationObjSpec');
      if (object.pubobjtype === 'PUBLICATIONOBJ_TABLE')
        requireOwn(tableOf(fields(object.pubtable).relation), out);
      else out.refuse('Add tables to supabase_realtime by name, never a whole schema.');
    }
  },
};

/** Whether the change may touch this; says why not when it may not. */
function requireOwn(name: Name, out: Collector): boolean {
  // Without a schema, `pg_…` names are Postgres' own tables.
  if (OWN_SCHEMAS.has(name.schema) && !(name.schema === '' && name.name.startsWith('pg_')))
    return true;
  out.refuse(
    `${full(name)} belongs to Supabase or Postgres, and changes there aren't allowed. Work in public (or private, for helper functions).`,
  );
  return false;
}

function requireOwnParts(parts: unknown, type: unknown, out: Collector): void {
  const names = list(parts);
  // A policy, trigger, rule or column is named after its table.
  const onTable = ['OBJECT_POLICY', 'OBJECT_TRIGGER', 'OBJECT_RULE', 'OBJECT_COLUMN'].includes(
    text(type),
  );
  requireOwn(nameOf(onTable || type === 'OBJECT_TABCONSTRAINT' ? names.slice(0, -1) : names), out);
}

function loseRows(message: string, table: Name, out: Collector): void {
  if (out.fresh.has(full(table)) && !out.renames) return;
  out.risk({ kind: 'data-loss', message: `${message}.`, table: full(table) });
}

/**
 * What else a statement does while it writes: deletes and updates in its `with`, and functions of the project's own
 * that can write.
 */
function checkWrites(value: unknown, out: Collector): void {
  walk(value, (kind, node) => {
    if (kind === 'DeleteStmt' || kind === 'UpdateStmt' || kind === 'InsertStmt') {
      void STATEMENTS[kind]!(node, out, { kind, node, text: '' });
      return false;
    }
    if (kind === 'FuncCall') {
      const name = nameOf(node.funcname);
      if (out.writing.has(full(name)))
        out.risk({
          kind: 'data-loss',
          message: `Runs the function ${shown(name)} now, which can change or delete rows.`,
        });
    }
    return undefined;
  });
}

/** The tables and functions an expression, a query or a body uses. */
function checkInside(value: unknown, out: Collector): void {
  walk(value, (kind, node) => {
    if (kind === 'Constraint' && node.pktable) {
      const target = tableOf(node.pktable);
      if (!isTable(target, 'auth', 'users')) requireOwn(target, out);
      checkInside([node.raw_expr, node.where_clause], out);
      return false;
    }
    if (kind === 'RangeVar') {
      const table = tableOf(node);
      if (table.schema === 'auth') {
        out.refuse(
          "auth.users can't be read here: it holds every visitor's email. Keep what the app shows about a person in a table of its own, with user_id uuid references auth.users(id).",
        );
      } else if (!OWN_SCHEMAS.has(table.schema)) {
        out.refuse(`${full(table)} can't be read here. Work with the tables in public.`);
      } else if (table.schema === '' && table.name.startsWith('pg_')) {
        out.refuse(`${table.name} is Postgres' own and can't be read here.`);
      }
    }
    if (kind === 'FuncCall') checkCall(nameOf(node.funcname), out);
    if (kind === 'A_Const') {
      const word = text(fields(node.sval).sval);
      if (word === 'user_metadata' || word === 'raw_user_meta_data')
        out.refuse(
          'Visitors can change their own user_metadata, so it must never decide what they may do. Keep roles in a table only the owner or a function can change.',
        );
    }
    if (kind === 'IntoClause')
      out.refuse('SELECT INTO makes a table without rules. Use create table.');
    return undefined;
  });
}

function checkCall({ schema, name }: Name, out: Collector): void {
  const known =
    OWN_SCHEMAS.has(schema) ||
    schema === 'pg_catalog' ||
    schema === 'extensions' ||
    (schema === 'auth' && AUTH_FUNCTIONS.has(name)) ||
    (schema === 'storage' && STORAGE_FUNCTIONS.has(name));
  if (known && !BLOCKED_FUNCTION_RE.test(name)) return;
  if (schema === 'net' || schema === 'http' || name.startsWith('http')) {
    out.refuse(
      "SQL doesn't call the internet here. Do it in a function (deploy_function): called from the page after saving, or on a schedule.",
    );
  } else if (schema === 'vault') {
    out.refuse("Keys aren't read in SQL. Functions read them with Deno.env.get.");
  } else {
    out.refuse(`${schema ? `${schema}.` : ''}${name}() can't be used here.`);
  }
}

function checkCreateTable(node: Fields, out: Collector): void {
  const table = tableOf(node.relation);
  requireOwn(table, out);
  // With IF NOT EXISTS, the one that's there may hold rows.
  if (node.if_not_exists !== true) out.fresh.add(full(table));
  if (fields(node.relation).relpersistence === 't')
    out.refuse('Temporary tables are gone when the change ends. Use a normal one.');
  checkInside(
    [node.tableElts, node.constraints, node.inhRelations, node.partbound, node.partspec],
    out,
  );
}

function checkAlterTable(node: Fields, out: Collector): void {
  const table = tableOf(node.relation);
  if (!requireOwn(table, out)) return;
  const view = node.objtype === 'OBJECT_VIEW';
  for (const raw of list(node.cmds)) {
    const command = as(raw, 'AlterTableCmd');
    const type = text(command.subtype);
    const column = text(command.name);
    if (type === 'AT_DropColumn') {
      if (out.renames || !out.addedColumns.has(`${full(table)}.${column}`)) {
        loseRows(
          `Deletes the column ${column} and everything in it from ${shown(table)}`,
          table,
          out,
        );
      }
    } else if (type === 'AT_AlterColumnType') {
      const next = as(as(command.def, 'ColumnDef').typeName, 'TypeName');
      const definition = fields(as(command.def, 'ColumnDef').typeName);
      const target = nameOf(next.names ?? definition.names).name;
      const limited = list(next.typmods ?? definition.typmods).length > 0;
      if (target !== 'text' || limited) {
        loseRows(
          `Changes the type of ${column} in ${shown(table)}, which can cut or refuse what's in it`,
          table,
          out,
        );
      }
    } else if (type === 'AT_DisableRowSecurity') {
      out.refuse(
        `Row level security stays on: without it, anyone could read and change ${shown(table)}. Change its policies instead.`,
      );
    } else if (view && type !== 'AT_SetRelOptions') {
      out.refuse('Write the whole view again with create or replace view.');
    } else if (!TABLE_COMMANDS.has(type)) {
      out.refuse(
        `This change to ${shown(table)} isn't allowed here (${type.replace(/^AT_/, '')}).`,
      );
    }
    if (type.endsWith('RelOptions') && view && !invoker(command.def)) out.refuse(VIEW_RULE);
    checkInside(command.def, out);
    checkWrites(command.def, out);
  }
  // Only now: one ALTER TABLE drops first and adds after, in whatever order it's written.
  for (const raw of list(node.cmds)) {
    const command = as(raw, 'AlterTableCmd');
    if (command.subtype === 'AT_AddColumn' && command.missing_ok !== true)
      out.addedColumns.add(`${full(table)}.${text(as(command.def, 'ColumnDef').colname)}`);
  }
}

const VIEW_RULE =
  "A view must read with its visitor's rights, or it shows everyone every row: create view … with (security_invoker = true) as …";

/** `with (security_invoker = true)` among a view's options. */
function invoker(options: unknown): boolean {
  const items = kindOf(options)?.kind === 'List' ? list(as(options, 'List').items) : list(options);
  return items.some((raw) => {
    const option = as(raw, 'DefElem');
    if (option.defname !== 'security_invoker') return false;
    const value = kindOf(option.arg);
    if (!value) return true;
    const word = text(value.node.sval) || (value.node.boolval === true ? 'true' : '');
    return ['true', 'on', '1'].includes(word) || value.node.ival === 1;
  });
}

function checkView(node: Fields, out: Collector): void {
  const view = tableOf(node.view);
  requireOwn(view, out);
  if (isPublic(view) && !invoker(node.options)) out.refuse(VIEW_RULE);
  checkInside(node.query, out);
}

// --- Functions --------------------------------------------------------------------------------------------------------

const BODY_STATEMENTS = new Set([
  'SelectStmt',
  'InsertStmt',
  'UpdateStmt',
  'DeleteStmt',
  'MergeStmt',
]);

async function checkFunction(node: Fields, out: Collector, statement: Statement): Promise<void> {
  const name = nameOf(node.funcname);
  if (!requireOwn(name, out)) return;
  if (node.is_procedure === true) {
    out.refuse('Procedures are not allowed. Write a function.');
    return;
  }
  const options = list(node.options).map((raw) => as(raw, 'DefElem'));
  const option = (key: string) => options.find((entry) => entry.defname === key)?.arg;
  const language = text(as(option('language'), 'String').sval).toLowerCase();
  const settings = options
    .filter((entry) => entry.defname === 'set')
    .map((entry) => text(as(entry.arg, 'VariableSetStmt').name));
  const definer = as(option('security'), 'Boolean').boolval === true;
  const trigger = nameOf(fields(node.returnType).names).name === 'trigger';
  const asks = (value: unknown) =>
    definer &&
    out.fullRights.push({
      name: shown(name),
      key: createdKey(node),
      kind: trigger ? 'trigger' : name.schema === 'private' ? 'private' : 'callable',
      asksWho: looksAtVisitor(value),
    });
  for (const setting of settings) {
    if (!['search_path', 'statement_timeout', 'timezone', 'TimeZone'].includes(setting))
      out.refuse(`A function can't set ${setting}.`);
  }
  if (definer) {
    if (!settings.includes('search_path'))
      out.refuse(
        `${shown(name)} runs with full rights, so it needs set search_path = '' and full names (public.bookings) inside: without them someone could trick it into running other code.`,
      );
  }
  checkInside(node.parameters, out);
  let body: Statement[];
  if (node.sql_body) {
    checkInside(node.sql_body, out);
    asks(node.sql_body);
    return;
  }
  if (language === 'sql') {
    const parsed = await parseSql(text(as(list(as(option('as'), 'List').items)[0], 'String').sval));
    if (!parsed.ok) {
      out.refuse(`The body of ${shown(name)} isn't valid SQL: ${parsed.message}.`);
      return;
    }
    body = parsed.statements;
  } else if (language === 'plpgsql') {
    const parsed = await parsePlpgsql(statement.text);
    if (!parsed.ok) {
      out.refuse(`The body of ${shown(name)} can't be read: ${parsed.message}.`);
      return;
    }
    if (parsed.dynamic)
      out.refuse(
        `${shown(name)} builds SQL while it runs (EXECUTE), which nobody can check. Write the statements themselves.`,
      );
    body = parsed.statements;
  } else {
    out.refuse(
      `Functions are written in sql or plpgsql, not ${language || 'an unnamed language'}.`,
    );
    return;
  }
  asks(body.map((inner) => ({ [inner.kind]: inner.node })));
  for (const inner of body) {
    if (!BODY_STATEMENTS.has(inner.kind))
      out.refuse(
        `${shown(name)} may only read and write rows, not ${head(inner)}. Change tables and rights in the change itself.`,
      );
    checkInside({ [inner.kind]: inner.node }, out);
  }
}

/** Whether it looks at who is calling: Supabase's sign-in functions, or a helper of the project's own in `private`. */
function looksAtVisitor(value: unknown): boolean {
  let found = false;
  walk(value, (kind, node) => {
    if (kind !== 'FuncCall') return;
    const { schema } = nameOf(node.funcname);
    if (schema === 'auth' || schema === 'private') found = true;
  });
  return found;
}

/** Supabase lets each of them call a new function in `public`, so closing one takes all three. */
const CALLERS = ['public', 'anon', 'authenticated'];

/**
 * EB6.11: nobody is asked about a function with full rights, so what can be checked is: one that visitors can call looks
 * at who is calling.
 */
function checkFullRights(out: Collector): void {
  for (const { name, key, kind, asksWho: checked } of out.fullRights) {
    const revoked = new Set(rolesFor(out.revokedFunctions, key));
    const granted = rolesFor(out.grantedFunctions, key).filter((role) => CALLERS.includes(role));
    const closed = CALLERS.every((role) => revoked.has(role)) && granted.length === 0;
    if (kind === 'callable' && !closed && !checked) {
      out.refuse(
        `${name} runs with full rights and any visitor could call it, but it never looks at who is calling. Use (select auth.uid()) in it to decide what this visitor may do, or make it private.${name}, or close it in this same change: revoke execute on function ${key} from public, anon, authenticated. Something visitors may all see (which times are free) goes in a table of its own that a trigger fills.`,
      );
      continue;
    }
    const who =
      kind === 'trigger'
        ? 'It runs on its own when rows change.'
        : kind === 'private' || closed
          ? 'Visitors can’t call it.'
          : 'Visitors can call it; it looks at who they are.';
    out.risk({
      kind: 'full-rights',
      message: `The database function ${name} skips the access rules and can read and change everything. ${who}`,
    });
  }
}

// --- Access rules -------------------------------------------------------------------------------------------------

function checkPolicy(node: Fields, out: Collector): void {
  const table = tableOf(node.table);
  const files = isTable(table, 'storage', 'objects');
  if (!files && !requireOwn(table, out)) return;
  checkInside([node.qual, node.with_check], out);
  // A restrictive policy only takes away.
  if (node.permissive === false) return;
  const roles = list(node.roles).map(roleName);
  for (const role of roles) {
    if (role !== 'public' && !GRANTEES.has(role))
      out.refuse(`Policies are for anon, authenticated or service_role, not ${role}.`);
  }
  // `alter policy` may leave the roles out: then they stay, and we don't know them.
  const strangers = roles.length === 0 || roles.includes('public') || roles.includes('anon');
  const visitors = strangers || roles.includes('authenticated');
  if (!visitors) return;
  const command = text(node.cmd_name) || 'all';
  const what = files ? 'files' : 'rows';
  const where = files ? 'the file storage' : shown(table);
  const reads = command === 'select' || command === 'all';
  const adds = command === 'insert' || command === 'all';
  const changes = ['update', 'delete', 'all'].includes(command);
  const using = node.qual ? opennessOf(node.qual) : 'depends';
  const adding = node.with_check
    ? opennessOf(node.with_check)
    : command === 'all'
      ? using
      : 'depends';
  const bucket = constantFor(node.qual ?? node.with_check, 'bucket_id') ?? ANY_BUCKET;
  const open = (to: 'anyone' | 'signed-in', rights: Right[], doing: string) =>
    out.risk({
      kind: 'open',
      message: `${to === 'anyone' ? 'Anyone, signed in or not,' : 'Every signed-in visitor'} can ${doing}.`,
      opens: { rights, to },
      ...(files ? { bucket } : { table: full(table) }),
    });
  const changing: Right[] = command === 'all' ? ['update', 'delete'] : [command as Right];
  if (strangers && using !== 'signed-in') {
    if (reads && using === 'everyone') open('anyone', ['select'], `see all ${what} in ${where}`);
    if (changes && node.qual && (using === 'everyone' || !asksWho(node.qual)))
      open('anyone', changing, `${verb(command)} ${what} in ${where}`);
  }
  if (strangers && adds && adding === 'everyone')
    open('anyone', ['insert'], `add ${what} to ${where}`);
  if (!strangers || using === 'signed-in') {
    if (reads && using !== 'depends') open('signed-in', ['select'], `see all ${what} in ${where}`);
    if (changes && using !== 'depends')
      open('signed-in', changing, `${verb(command)} all ${what} in ${where}`);
  }
}

const verb = (command: string) =>
  command === 'delete' ? 'delete' : command === 'update' ? 'change' : 'change and delete';

function checkGrant(node: Fields, out: Collector): void {
  const roles = list(node.grantees).map(roleName);
  const type = text(node.objtype);
  const giving = node.is_grant === true;
  if (text(node.targtype) !== 'ACL_TARGET_OBJECT') {
    if (giving && !(roles.length > 0 && roles.every((role) => role === 'service_role')))
      out.refuse('Grant rights table by table, so none is opened by accident.');
    return;
  }
  if (node.grant_option === true) out.refuse('WITH GRANT OPTION is not allowed.');
  for (const object of list(node.objects)) {
    if (type === 'OBJECT_SCHEMA') {
      if (giving && text(as(object, 'String').sval) !== 'private')
        out.refuse('Rights on Supabase’s own schemas stay as they are.');
    } else if (type === 'OBJECT_FUNCTION' || type === 'OBJECT_ROUTINE') {
      const name = nameOf(as(object, 'ObjectWithArgs').objname);
      requireOwn(name, out);
      if (
        giving &&
        isPublic(name) &&
        out.knownFullRights.has(full(name)) &&
        !out.createdFunctions.has(full(name)) &&
        roles.some((role) => CALLERS.includes(role))
      ) {
        out.refuse(
          `${shown(name)} runs with full rights. To let visitors call it, write the whole function again in this change, so it can be checked.`,
        );
      }
    } else if (type === 'OBJECT_TABLE' || type === 'OBJECT_SEQUENCE') {
      requireOwn(tableOf(object), out);
    } else if (type !== 'OBJECT_TYPE') {
      out.refuse(
        `Rights on this aren't changed here (${type.replace('OBJECT_', '').toLowerCase()}).`,
      );
    }
  }
  if (!giving) return;
  for (const role of roles) {
    if (role === 'public' && type !== 'OBJECT_FUNCTION')
      out.refuse('Grant to anon or authenticated by name, not to public.');
    else if (role !== 'public' && !GRANTEES.has(role))
      out.refuse(`Rights go to anon, authenticated or service_role, not ${role}.`);
  }
  if (type === 'OBJECT_TABLE' && roles.some((role) => BROWSER_ROLES.has(role))) {
    const rights = list(node.privileges).map((raw) => text(as(raw, 'AccessPriv').priv_name));
    if (rights.length === 0 || rights.some((right) => !TABLE_RIGHTS.has(right)))
      out.refuse(
        'Visitors get select, insert, update and delete, each only when the app needs it. Name them: grant select, insert on public.bookings to authenticated.',
      );
    for (const object of list(node.objects)) {
      for (const role of roles) {
        if (role === 'anon' || role === 'authenticated')
          out.browserGrants.push({ table: full(tableOf(object)), role, rights: rights as Right[] });
      }
    }
  }
}

function checkNewTables(out: Collector): void {
  for (const table of out.created) {
    if (!table.startsWith('public.')) continue;
    const roles = out.grants.get(table) ?? new Set();
    const serverOnly =
      roles.has('service_role') && ![...roles].some((role) => BROWSER_ROLES.has(role));
    const missing = [
      ...(out.rls.has(table) ? [] : ['row level security']),
      ...(roles.size > 0 ? [] : ['a grant']),
      ...(out.policies.has(table) || serverOnly ? [] : ['a policy']),
    ];
    if (missing.length > 0)
      out.refuse(
        `The new table ${table} needs ${missing.join(' and ')} in this same change. For rows that belong to a visitor:\n${accessLines(table)}\nFor a table only functions use: enable row level security, then grant all on ${table} to service_role.`,
      );
  }
}

// --- Rows, files and schedules ----------------------------------------------------------------------------------------

const DROPPABLE = new Set([
  'OBJECT_TABLE',
  'OBJECT_VIEW',
  'OBJECT_MATVIEW',
  'OBJECT_INDEX',
  'OBJECT_SEQUENCE',
  'OBJECT_TYPE',
  'OBJECT_DOMAIN',
  'OBJECT_FUNCTION',
  'OBJECT_POLICY',
  'OBJECT_TRIGGER',
]);

function checkDrop(node: Fields, out: Collector): void {
  const type = text(node.removeType);
  if (!DROPPABLE.has(type)) {
    out.refuse(`This can't be dropped from here (${type.replace('OBJECT_', '').toLowerCase()}).`);
    return;
  }
  if (node.behavior === 'DROP_CASCADE' && type !== 'OBJECT_TABLE')
    out.refuse(
      'Leave out CASCADE: it also drops things this change doesn’t name. Drop each of them by name first.',
    );
  for (const object of list(node.objects)) {
    if (type === 'OBJECT_FUNCTION') {
      requireOwn(nameOf(as(object, 'ObjectWithArgs').objname), out);
      continue;
    }
    if (type === 'OBJECT_TYPE' || type === 'OBJECT_DOMAIN') {
      requireOwn(nameOf(as(object, 'TypeName').names), out);
      continue;
    }
    const parts = list(as(object, 'List').items);
    const named = nameOf(
      type === 'OBJECT_POLICY' || type === 'OBJECT_TRIGGER' ? parts.slice(0, -1) : parts,
    );
    const theirs =
      (type === 'OBJECT_POLICY' && isTable(named, 'storage', 'objects')) ||
      (type === 'OBJECT_TRIGGER' && isTable(named, 'auth', 'users'));
    if (type === 'OBJECT_POLICY') {
      out.droppedPolicies.push({
        table: theirs ? 'storage.objects' : full(named),
        name: text(as(parts.at(-1), 'String').sval),
      });
    }
    if (theirs || !requireOwn(named, out)) continue;
    if (type === 'OBJECT_TABLE')
      loseRows(`Deletes the table ${shown(named)} and everything in it`, named, out);
  }
}

function checkUpdate(node: Fields, out: Collector): void {
  const table = tableOf(node.relation);
  const targets = list(node.targetList).map((raw) => as(raw, 'ResTarget'));
  checkInside([node.targetList, node.whereClause, node.fromClause, node.withClause], out);
  checkWrites([node.targetList, node.whereClause, node.fromClause, node.withClause], out);
  if (isTable(table, 'storage', 'buckets')) {
    for (const target of targets) {
      if (target.name === 'public')
        bucketAccess(target.val, constantFor(node.whereClause, 'id'), out);
    }
    return;
  }
  if (!requireOwn(table, out)) return;
  // Filling a column this change just added, or only the empty ones, takes nothing away.
  const empty = as(node.whereClause, 'NullTest');
  const fillsEmpty =
    empty.nulltesttype === 'IS_NULL' &&
    targets.length === 1 &&
    columnOf(empty.arg) === targets[0]!.name;
  const fillsNew = targets.every((target) =>
    out.addedColumns.has(`${full(table)}.${text(target.name)}`),
  );
  if (fillsEmpty || (fillsNew && !out.renames)) return;
  loseRows(
    `Overwrites ${targets.map((target) => text(target.name)).join(', ')} in ${node.whereClause ? 'some rows' : 'every row'} of ${shown(table)}`,
    table,
    out,
  );
}

function bucketAccess(value: unknown, bucket: string | null, out: Collector): void {
  const constant = fields(as(value, 'A_Const').boolval);
  if (kindOf(value)?.kind !== 'A_Const')
    out.refuse('Write true or false for a bucket’s public column.');
  else if (constant.boolval === true)
    out.risk({
      kind: 'open',
      message: `Anyone with the link can open every file in ${bucket ? `the bucket ${bucket}` : 'a file bucket'}.`,
      opens: { rights: ['select'], to: 'anyone' },
      bucket: bucket ?? ANY_BUCKET,
    });
}

const BUCKET_COLUMNS = new Set(['id', 'name', 'public', 'file_size_limit', 'allowed_mime_types']);

function checkInsert(node: Fields, out: Collector): void {
  const table = tableOf(node.relation);
  const query = as(node.selectStmt, 'SelectStmt');
  checkInside([node.selectStmt, node.withClause, node.onConflictClause], out);
  checkWrites([node.selectStmt, node.withClause, node.onConflictClause], out);
  if (isTable(table, 'storage', 'buckets')) {
    const columns = list(node.cols).map((raw) => text(as(raw, 'ResTarget').name));
    const rows = list(query.valuesLists).map((raw) => list(as(raw, 'List').items));
    if (
      columns.length === 0 ||
      rows.length === 0 ||
      columns.some((column) => !BUCKET_COLUMNS.has(column))
    ) {
      out.refuse(
        "Make a bucket with: insert into storage.buckets (id, name, public) values ('photos', 'photos', false);",
      );
      return;
    }
    for (const row of rows) {
      const at = columns.indexOf('public');
      const id = text(fields(as(row[columns.indexOf('id')], 'A_Const').sval).sval);
      if (at >= 0) bucketAccess(row[at], id || null, out);
    }
    return;
  }
  if (!requireOwn(table, out)) return;
  if (fields(node.onConflictClause).action === 'ONCONFLICT_UPDATE')
    loseRows(`Overwrites rows of ${shown(table)} that are already there`, table, out);
}

/** Alone, a SELECT only runs functions: the ones that make and stop schedules, or set a counter. */
async function checkSelect(node: Fields, out: Collector): Promise<void> {
  const calls = list(node.targetList).map((raw) => as(as(raw, 'ResTarget').val, 'FuncCall'));
  const plain = !node.fromClause && !node.withClause && !node.intoClause && !node.valuesLists;
  for (const call of calls) {
    const { schema, name } = nameOf(call.funcname);
    if (plain && schema === 'cron' && name === 'schedule') {
      // eslint-disable-next-line no-await-in-loop -- pure work
      await checkSchedule(list(call.args), out);
    } else if (plain && schema === 'cron' && name === 'unschedule') {
      checkInside(call.args, out);
    } else if (plain && name === 'setval' && (schema === '' || schema === 'pg_catalog')) {
      checkInside(call.args, out);
    } else {
      out.refuse(
        'A change changes the database. To read it, use query_database. (Schedules: select cron.schedule(name, times, command).)',
      );
    }
  }
}

async function checkSchedule(args: unknown[], out: Collector): Promise<void> {
  const [name, , command] = args.map((arg) => text(fields(as(arg, 'A_Const').sval).sval));
  if (args.length !== 3 || !name || !command) {
    out.refuse(
      "Write a schedule with three texts: select cron.schedule('clean-up', '0 3 * * *', 'delete from public.drafts where …').",
    );
    return;
  }
  const parsed = await parseSql(command);
  if (!parsed.ok) {
    out.refuse(`The command of the schedule ${name} isn't valid SQL: ${parsed.message}.`);
    return;
  }
  for (const { kind, node } of parsed.statements) {
    if (!BODY_STATEMENTS.has(kind)) {
      out.refuse(`The schedule ${name} may only read and write rows or call a function of yours.`);
      continue;
    }
    checkInside({ [kind]: node }, out);
    walk({ [kind]: node }, (inner, call) => {
      if (inner !== 'FuncCall' || !out.writing.has(full(nameOf(call.funcname)))) return;
      out.risk({
        kind: 'data-loss',
        message: `On a schedule (${name}), runs the function ${shown(nameOf(call.funcname))}, which can change or delete rows.`,
      });
    });
    // It runs with full rights, on its own, again and again.
    walk({ [kind]: node }, (inner, statement) => {
      if (['DeleteStmt', 'UpdateStmt', 'MergeStmt'].includes(inner)) {
        const table = tableOf(statement.relation);
        out.risk({
          kind: 'data-loss',
          message: `On a schedule (${name}), ${inner === 'DeleteStmt' ? 'deletes' : 'changes'} rows in ${shown(table)}.`,
          table: full(table),
        });
      }
    });
  }
}
