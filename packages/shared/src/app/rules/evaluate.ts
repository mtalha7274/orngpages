import type { AppCollection } from '../schema';
import { resolveRuleField, type ValueClass } from './check';
import type { RuleCaller, RuleData } from './compile-sql';
import type { RuleExpr } from './parse';

/** The parts of an `app_records` row a rule can see. */
export interface RuleRecord {
  id: string;
  data: Record<string, unknown>;
  stock: number | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  /** BUILDER-ENHANCEMENTS J1: the visitor account that added it; null or missing when the owner did. */
  createdBy?: string | null;
}

type Value = string | number | boolean | null;

/**
 * DYNAMIC-SITES-PLAN §4.2: a checked rule against one record in memory (single records, access tests). Same meaning as
 * `compileRuleToSql`: missing values are null, comparisons with null are false except `==`/`!=` with null, and
 * every condition is true or false.
 */
export function evaluateRule(
  expr: RuleExpr,
  collection: AppCollection,
  record: RuleRecord,
  caller: RuleCaller,
): boolean {
  const value = (node: RuleExpr): Value => {
    switch (node.kind) {
      case 'literal':
        return node.value;
      case 'now':
        return caller.now.getTime();
      case 'auth':
        return node.path.length
          ? (caller.auth?.[node.path[0] as 'id' | 'role'] ?? null)
          : Boolean(caller.auth);
      case 'data':
        return normalize(
          caller.data?.[node.name],
          resolveRuleField(collection, node.name).valueClass,
        );
      case 'field': {
        const field = resolveRuleField(collection, node.name);
        switch (field.storage.in) {
          case 'stock':
            return record.stock;
          case 'column':
            return normalize(record[field.storage.column], field.valueClass);
          case 'data':
            return normalize(record.data[field.storage.name], field.valueClass);
        }
      }
      // falls through: the checker rejects every other kind as a value
      default:
        throw new Error(`Unchecked rule: ${node.kind} is not a value`);
    }
  };

  const condition = (node: RuleExpr): boolean => {
    switch (node.kind) {
      case 'literal':
        return node.value === true;
      case 'owner':
        return caller.isOwner;
      case 'auth':
      case 'signedIn':
        return Boolean(caller.auth);
      case 'call': {
        const first = (node.args[0] as { value: string }).value;
        if (node.name === 'role') return caller.auth?.role === first;
        if (node.name === 'changed')
          return (
            Object.hasOwn(caller.data ?? {}, first) &&
            value({ kind: 'field', name: first }) !== value({ kind: 'data', name: first })
          );
        if (!caller.auth && node.args.some((arg) => arg.kind === 'auth' && arg.path.length))
          return false;
        return (caller.related?.[first] ?? []).some((row) => {
          for (let i = 1; i < node.args.length; i += 2)
            if (
              (relatedValue(row, (node.args[i] as { value: string }).value) ?? null) !==
              value(node.args[i + 1]!)
            )
              return false;
          return true;
        });
      }
      case 'field':
        return value(node) === true;
      case 'not':
        return !condition(node.expr);
      case 'and':
        return condition(node.left) && condition(node.right);
      case 'or':
        return condition(node.left) || condition(node.right);
      case 'compare': {
        if (!caller.auth && [node.left, node.right].some((n) => n.kind === 'auth' && n.path.length))
          return false;
        const left = value(node.left);
        const right = value(node.right);
        switch (node.op) {
          case '==':
            return left === right;
          case '!=':
            return left !== right;
        }
        if (left === null || right === null) {
          return false;
        }
        switch (node.op) {
          case '<':
            return left < right;
          case '<=':
            return left <= right;
          case '>':
            return left > right;
          case '>=':
            return left >= right;
        }
        return false;
      }
      case 'in': {
        if (node.right.kind !== 'list') {
          throw new Error('Unchecked rule: "in" without a list');
        }
        const left = value(node.left);
        return (
          left !== null &&
          node.right.items.some((item) => item.kind === 'literal' && item.value === left)
        );
      }
      default:
        throw new Error(`Unchecked rule: ${node.kind} is not a condition`);
    }
  };

  return condition(expr);
}

/** A related row's value for `exists()`: its id and built-in `createdBy` columns, or a field. */
function relatedValue(row: RuleData, field: string): unknown {
  if (field === 'id') return row.id;
  // Same as the SQL: a field of that name first, then the built-in column.
  if (field === 'createdBy') return row.data.createdBy ?? row.createdBy ?? null;
  return row.data[field];
}

/** Stored values as the SQL casts see them: dates as epoch ms, numbers as numbers, anything else missing as null. */
function normalize(raw: unknown, valueClass: ValueClass): Value {
  if (raw === undefined || raw === null) {
    return null;
  }
  switch (valueClass) {
    case 'datetime': {
      const time =
        raw instanceof Date
          ? raw.getTime()
          : typeof raw === 'string'
            ? Date.parse(raw)
            : Number.NaN;
      return Number.isNaN(time) ? null : time;
    }
    case 'number':
      return typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw !== ''
          ? Number(raw)
          : null;
    case 'boolean':
      return typeof raw === 'boolean' ? raw : null;
    case 'text':
      return typeof raw === 'string'
        ? raw
        : typeof raw === 'number' || typeof raw === 'boolean'
          ? String(raw)
          : null;
    default:
      return null;
  }
}
