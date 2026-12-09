import type { AppCollection } from '../schema';
import { resolveRuleField, type ValueClass } from './check';
import type { RuleExpr } from './parse';

/**
 * DYNAMIC-SITES-PLAN §4.2: a checked rule as a SQL boolean for the `WHERE` of an `app_records` query. Field names and
 * values are always parameters, never spliced into the text. Every part is two-valued (true or false, never NULL),
 * so `!` means the same here as in `evaluate.ts`; the parity test runs both.
 */

export interface RuleCaller {
  /** The site's owner (owner routes, preview). Visitors are never the owner. */
  isOwner: boolean;
  auth?: { id: string; role: string } | null;
  data?: Record<string, unknown>;
  related?: Record<string, RuleData[]>;
  /** `now` in rules; passed in so SQL and the in-memory check agree. */
  now: Date;
}

export interface RuleData {
  id: string;
  data: Record<string, unknown>;
  /** The visitor account that added it (BUILDER-ENHANCEMENTS J1). */
  createdBy?: string | null;
}

export interface CompiledRule {
  sql: string;
  params: unknown[];
}

export interface CompileOptions {
  /** The table alias of `app_records` in the query (default: app_records). */
  alias?: string;
  /** Placeholders start after the query's own (`$<paramOffset + 1>`). */
  paramOffset?: number;
}

const CAST: Record<ValueClass, string> = {
  text: '',
  number: '::numeric',
  boolean: '::boolean',
  datetime: '::timestamptz',
};

export function compileRuleToSql(
  expr: RuleExpr,
  collection: AppCollection,
  caller: RuleCaller,
  options: CompileOptions = {},
): CompiledRule {
  const params: unknown[] = [];
  const offset = options.paramOffset ?? 0;
  const alias = options.alias ?? 'app_records';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error('Invalid record table alias');
  const column = (name: string) => `"${alias}"."${name}"`;
  const param = (value: unknown, cast: string) => {
    params.push(value);
    return `$${offset + params.length}${cast}`;
  };

  /** A value (field, literal, `now`); NULL when missing. */
  const value = (node: RuleExpr): string => {
    switch (node.kind) {
      case 'literal':
        if (node.value === null) {
          return 'NULL';
        }
        return typeof node.value === 'string'
          ? param(node.value, '::text')
          : typeof node.value === 'number'
            ? param(node.value, '::numeric')
            : node.value
              ? 'TRUE'
              : 'FALSE';
      case 'now':
        return param(caller.now.toISOString(), '::timestamptz');
      case 'auth':
        return node.path.length
          ? param(caller.auth?.[node.path[0] as 'id' | 'role'] ?? null, '::text')
          : caller.auth
            ? 'TRUE'
            : 'FALSE';
      case 'data': {
        const field = resolveRuleField(collection, node.name);
        return param(caller.data?.[node.name] ?? null, CAST[field.valueClass] || '::text');
      }
      case 'field': {
        const field = resolveRuleField(collection, node.name);
        switch (field.storage.in) {
          case 'stock':
            return column('stock');
          case 'column':
            return field.storage.column === 'id' || field.storage.column === 'createdBy'
              ? `${column(field.storage.column)}::text`
              : column(field.storage.column);
          case 'data':
            return `((${column('data')} ->> ${param(field.storage.name, '::text')})${CAST[field.valueClass]})`;
        }
      }
      // falls through: the checker rejects every other kind as a value
      default:
        throw new Error(`Unchecked rule: ${node.kind} is not a value`);
    }
  };

  /** A condition: always TRUE or FALSE. */
  const condition = (node: RuleExpr): string => {
    switch (node.kind) {
      case 'literal':
        return node.value === true ? 'TRUE' : 'FALSE';
      case 'owner':
        return caller.isOwner ? 'TRUE' : 'FALSE';
      case 'auth':
      case 'signedIn':
        return caller.auth ? 'TRUE' : 'FALSE';
      case 'call': {
        if (node.name === 'role')
          return caller.auth?.role === (node.args[0] as { value: unknown }).value
            ? 'TRUE'
            : 'FALSE';
        if (node.name === 'changed') {
          const name = String((node.args[0] as { value: unknown }).value);
          return Object.hasOwn(caller.data ?? {}, name)
            ? `(${value({ kind: 'field', name })} IS DISTINCT FROM ${value({ kind: 'data', name })})`
            : 'FALSE';
        }
        if (!caller.auth && node.args.some((arg) => arg.kind === 'auth' && arg.path.length))
          return 'FALSE';
        const name = (node.args[0] as { value: unknown }).value;
        const predicates = [
          `related."projectId" = ${column('projectId')}`,
          `related."env" = ${column('env')}`,
          `related."deletedAt" IS NULL`,
          `related."collection" = ${param(name, '::text')}`,
        ];
        for (let i = 1; i < node.args.length; i += 2) {
          const field = (node.args[i] as { value: unknown }).value;
          // `createdBy` is the built-in column unless the target declares a field of that name (its data holds it).
          const target =
            field === 'id'
              ? 'related.id::text'
              : field === 'createdBy'
                ? `COALESCE(related."data" ->> 'createdBy', related."createdBy"::text)`
                : `(related."data" ->> ${param(field, '::text')})`;
          predicates.push(`${target} IS NOT DISTINCT FROM (${value(node.args[i + 1]!)}::text)`);
        }
        return `EXISTS (SELECT 1 FROM app_records related WHERE ${predicates.join(' AND ')})`;
      }
      case 'field':
        return `COALESCE(${value(node)}, FALSE)`;
      case 'not':
        return `(NOT ${condition(node.expr)})`;
      case 'and':
        return `(${condition(node.left)} AND ${condition(node.right)})`;
      case 'or':
        return `(${condition(node.left)} OR ${condition(node.right)})`;
      case 'compare': {
        if (!caller.auth && [node.left, node.right].some((n) => n.kind === 'auth' && n.path.length))
          return 'FALSE';
        const left = value(node.left);
        const right = value(node.right);
        if (node.op === '==') {
          return `(${left} IS NOT DISTINCT FROM ${right})`;
        }
        if (node.op === '!=') {
          return `(${left} IS DISTINCT FROM ${right})`;
        }
        return `COALESCE(${left} ${node.op} ${right}, FALSE)`;
      }
      case 'in': {
        if (node.right.kind !== 'list') {
          throw new Error('Unchecked rule: "in" without a list');
        }
        const items = node.right.items.map((item) => (item.kind === 'literal' ? item.value : null));
        const numeric = typeof items[0] === 'number';
        return `COALESCE(${value(node.left)} = ANY(${param(items, numeric ? '::numeric[]' : '::text[]')}), FALSE)`;
      }
      default:
        throw new Error(`Unchecked rule: ${node.kind} is not a condition`);
    }
  };

  return { sql: condition(expr), params };
}
