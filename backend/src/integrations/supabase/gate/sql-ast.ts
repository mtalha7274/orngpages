import { hasSqlDetails, parse, parsePlPgSQL } from 'libpg-query';

/**
 * EXTERNAL-BACKEND-PLAN EB4.1: SQL read by Postgres' own parser, never by pattern matching. The tree is walked as plain
 * objects: a node is `{ Kind: { …fields } }`, as `libpg-query` gives it.
 */
export type Fields = Record<string, unknown>;

export interface Statement {
  /** `CreateStmt`, `CreatePolicyStmt`… */
  kind: string;
  node: Fields;
  text: string;
}

export type ParsedSql =
  { ok: true; statements: Statement[] } | { ok: false; message: string; line: number | null };

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');
export const fields = (value: unknown): Fields => (isObject(value) ? value : {});

/** `{ Kind: fields }` taken apart; null for anything else. */
export function kindOf(value: unknown): { kind: string; node: Fields } | null {
  if (!isObject(value)) return null;
  const [kind] = Object.keys(value);
  return kind && /^[A-Z]/.test(kind) ? { kind, node: fields(value[kind]) } : null;
}

/** The fields of a wrapped node of this kind; empty when it's another. */
export function as(value: unknown, kind: string): Fields {
  const found = kindOf(value);
  return found?.kind === kind ? found.node : {};
}

/** Fields whose type Postgres knows, so the tree holds them without their kind. */
const UNWRAPPED: Record<string, string> = {
  relation: 'RangeVar',
  pktable: 'RangeVar',
  larg: 'SelectStmt',
  rarg: 'SelectStmt',
  intoClause: 'IntoClause',
};

/** Every node under (and in) `value`, in order. Return false to leave a node's inside alone. */
export function walk(value: unknown, visit: (kind: string, node: Fields) => boolean | void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, inner] of Object.entries(value)) {
    const kind = /^[A-Z]/.test(key) ? key : UNWRAPPED[key];
    if (kind && isObject(inner) && !kindOf(inner) && visit(kind, inner) === false) continue;
    walk(inner, visit);
  }
}

export interface Name {
  /** Empty for a name without one, which is `public` in a change. */
  schema: string;
  name: string;
}

/** `[{ String: { sval } }, …]` as schema and name (`auth.uid`). */
export function nameOf(parts: unknown): Name {
  const words = list(parts).map((part) => text(as(part, 'String').sval));
  return { schema: words.at(-2) ?? '', name: words.at(-1) ?? '' };
}

/** A table as a statement names it (a `RangeVar`, wrapped or not). */
export function tableOf(value: unknown): Name {
  const found = kindOf(value)?.kind === 'RangeVar' ? as(value, 'RangeVar') : fields(value);
  return { schema: text(found.schemaname), name: text(found.relname) };
}

function problem(error: unknown, sql: string): { ok: false; message: string; line: number | null } {
  const message = error instanceof Error ? error.message : 'It could not be read.';
  const at = hasSqlDetails(error) ? (error.sqlDetails?.cursorPosition ?? null) : null;
  return {
    ok: false,
    message: message.slice(0, 300),
    line: at === null || at < 0 ? null : sql.slice(0, at).split('\n').length,
  };
}

export async function parseSql(sql: string): Promise<ParsedSql> {
  try {
    const tree = await parse(sql);
    const bytes = Buffer.from(sql, 'utf8');
    const statements = list(tree.stmts).flatMap((raw): Statement[] => {
      const { stmt, stmt_location: start, stmt_len: length } = fields(raw);
      const found = kindOf(stmt);
      if (!found) return [];
      const from = typeof start === 'number' ? start : 0;
      const to = typeof length === 'number' && length > 0 ? from + length : bytes.length;
      return [{ ...found, text: bytes.subarray(from, to).toString('utf8').trim() }];
    });
    return { ok: true, statements };
  } catch (error) {
    return problem(error, sql);
  }
}

/** `PLpgSQL_expr.parseMode`: how its text is to be read. */
const EXPRESSION = 2;
const ASSIGNMENT = 3;

export type ParsedBody =
  { ok: true; statements: Statement[]; dynamic: boolean } | { ok: false; message: string };

/** The SQL inside a PL/pgSQL function, statement by statement, and whether it builds SQL while it runs. */
export async function parsePlpgsql(createFunction: string): Promise<ParsedBody> {
  let tree: unknown;
  try {
    tree = await parsePlPgSQL(createFunction);
  } catch (error) {
    return { ok: false, message: problem(error, createFunction).message };
  }
  const queries: string[] = [];
  let dynamic = false;
  walk(tree, (kind, node) => {
    if (kind.startsWith('PLpgSQL_stmt_dyn')) dynamic = true;
    // `return query execute …` and cursors over built text.
    if ('dynquery' in node) dynamic = true;
    if (kind !== 'PLpgSQL_expr') return;
    const query = text(node.query);
    if (node.parseMode === EXPRESSION) queries.push(`select ${query}`);
    else if (typeof node.parseMode === 'number' && node.parseMode >= ASSIGNMENT)
      queries.push(`select ${query.replace(/^[^=]*?:?=/, '')}`);
    else queries.push(query);
  });
  const statements: Statement[] = [];
  for (const query of queries) {
    // eslint-disable-next-line no-await-in-loop -- one function's handful of statements
    const parsed = await parseSql(query);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    statements.push(...parsed.statements);
  }
  return { ok: true, statements, dynamic };
}
