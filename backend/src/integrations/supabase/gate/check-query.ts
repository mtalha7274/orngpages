import { BLOCKED_FUNCTION_RE } from './check-change';
import { nameOf, parseSql, tableOf, walk } from './sql-ast';

/**
 * EXTERNAL-BACKEND-PLAN EB4.6: a question to an owner's database, decided before it's asked. Supabase runs it as a role
 * that can't write; this keeps it away from what that role could still read: keys, sessions, passwords and emails.
 */

const MAX_QUERY_LENGTH = 20_000;
/** Where the app's own data is, its files' names, and its timers. */
const SCHEMAS = new Set(['', 'public', 'private', 'storage', 'cron', 'information_schema']);
/** What Postgres knows about the app's tables. The rest of its catalog holds other people's statements and settings. */
const CATALOG = new Set([
  'pg_attribute',
  'pg_class',
  'pg_constraint',
  'pg_enum',
  'pg_extension',
  'pg_index',
  'pg_indexes',
  'pg_namespace',
  'pg_policies',
  'pg_policy',
  'pg_proc',
  'pg_tables',
  'pg_trigger',
  'pg_type',
  'pg_views',
]);
const FUNCTION_SCHEMAS = new Set(['', 'public', 'private', 'pg_catalog', 'extensions']);
/** Older projects keep a signing key in their settings. */
const READS_SETTINGS_RE = /^(?:current_setting|pg_show_all_settings)$/;

export type QueryCheck = { ok: true; sql: string } | { ok: false; message: string };

const refused = (message: string): QueryCheck => ({ ok: false, message });

/** The one statement, wrapped so that never more than `rows` come back. */
export async function checkQuery(sql: string, rows: number): Promise<QueryCheck> {
  if (sql.length > MAX_QUERY_LENGTH)
    return refused('This query is too long. Ask for less at once.');
  const parsed = await parseSql(sql);
  if (!parsed.ok) {
    return refused(
      `This isn't valid SQL: ${parsed.message}${parsed.line ? ` (line ${parsed.line})` : ''}.`,
    );
  }
  const [statement, ...more] = parsed.statements;
  if (!statement || more.length > 0) return refused('Send one SELECT at a time.');
  if (statement.kind !== 'SelectStmt') {
    return refused('This only reads: send a SELECT. A change goes through change_database.');
  }
  let problem: string | null = null;
  walk({ [statement.kind]: statement.node }, (kind, node) => {
    problem ??= problemWith(kind, node);
  });
  if (problem) return refused(problem);
  // On its own lines, so a comment at its end can't swallow what follows.
  return { ok: true, sql: `select * from (\n${statement.text}\n) as answer limit ${rows}` };
}

function problemWith(kind: string, node: Record<string, unknown>): string | null {
  if (kind === 'IntoClause') return 'SELECT INTO makes a table. Send a plain SELECT.';
  if (kind === 'LockingClause') return 'This only reads: leave out FOR UPDATE.';
  if (['InsertStmt', 'UpdateStmt', 'DeleteStmt', 'MergeStmt'].includes(kind)) {
    return 'This only reads. A change goes through change_database.';
  }
  if (kind === 'RangeVar') {
    const { schema, name } = tableOf(node);
    if (schema === 'auth') {
      return "Visitors' accounts (auth) can't be read here: they hold emails, passwords and sessions. get_backend says how many there are.";
    }
    const own = SCHEMAS.has(schema) && !(schema === '' && name.startsWith('pg_'));
    const known = (schema === '' || schema === 'pg_catalog') && CATALOG.has(name);
    if (!own && !known) return `${schema ? `${schema}.` : ''}${name} can't be read here.`;
  }
  if (kind === 'FuncCall') {
    const { schema, name } = nameOf(node.funcname);
    if (
      !FUNCTION_SCHEMAS.has(schema) ||
      BLOCKED_FUNCTION_RE.test(name) ||
      READS_SETTINGS_RE.test(name)
    ) {
      return `${schema ? `${schema}.` : ''}${name}() can't be used here.`;
    }
  }
  return null;
}
