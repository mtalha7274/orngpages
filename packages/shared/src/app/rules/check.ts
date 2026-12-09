import { isPrivateField } from '../fields';
import type { AppCollection, AppField } from '../schema';
import type { RuleExpr } from './parse';

export const RULE_OPERATIONS = ['list', 'view', 'create', 'update', 'delete'] as const;
export type RuleOperation = (typeof RULE_OPERATIONS)[number];

/** What a value is, for comparisons. Other field types (markdown, json, images, …) can't be used in rules yet. */
export type ValueClass = 'text' | 'number' | 'boolean' | 'datetime';

/** Where a field's value lives in `app_records`. */
export type FieldStorage =
  | { in: 'data'; name: string }
  | { in: 'stock' }
  | { in: 'column'; column: 'id' | 'createdAt' | 'updatedAt' | 'createdBy' };

export interface ResolvedField {
  valueClass: ValueClass;
  storage: FieldStorage;
}

const CLASS_BY_TYPE: Partial<Record<AppField['type'], ValueClass>> = {
  text: 'text',
  slug: 'text',
  select: 'text',
  email: 'text',
  phone: 'text',
  url: 'text',
  integer: 'number',
  number: 'number',
  money: 'number',
  stock: 'number',
  boolean: 'boolean',
  datetime: 'datetime',
};

const SYSTEM_COLUMNS: Record<string, ResolvedField> = {
  id: { valueClass: 'text', storage: { in: 'column', column: 'id' } },
  createdAt: { valueClass: 'datetime', storage: { in: 'column', column: 'createdAt' } },
  updatedAt: { valueClass: 'datetime', storage: { in: 'column', column: 'updatedAt' } },
  /** BUILDER-ENHANCEMENTS J1: the visitor account that added the record (null when the owner did). */
  createdBy: { valueClass: 'text', storage: { in: 'column', column: 'createdBy' } },
};

/** A built-in column's name, unless the collection declares a field of that name (older schemas may have a
 * `createdBy` field of their own, which keeps its meaning). */
export function isBuiltInColumn(collection: AppCollection, name: string): boolean {
  return Object.hasOwn(SYSTEM_COLUMNS, name) && !collection.fields[name];
}

export class RuleCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleCheckError';
  }
}

/** A field a rule may use, or why not. Throws `RuleCheckError`. */
export function resolveRuleField(collection: AppCollection, name: string): ResolvedField {
  if (isBuiltInColumn(collection, name)) {
    return SYSTEM_COLUMNS[name]!;
  }
  const field = collection.fields[name];
  if (!field) {
    throw new RuleCheckError(`There is no field "${name}" in this collection`);
  }
  if (isPrivateField(field)) {
    throw new RuleCheckError(
      `Rules can't use "${name}": it's hidden or personal, and a rule on it would let visitors learn its values`,
    );
  }
  if (field.type === 'relation' && field.many) {
    throw new RuleCheckError(`Rules can't use "${name}" yet: it links to several records`);
  }
  const valueClass = field.type === 'relation' ? 'text' : CLASS_BY_TYPE[field.type];
  if (!valueClass) {
    throw new RuleCheckError(`Rules can't use "${name}": ${field.type} fields can't be compared`);
  }
  return { valueClass, storage: field.type === 'stock' ? { in: 'stock' } : { in: 'data', name } };
}

type Typed = ValueClass | 'null' | { list: ValueClass | null };

const NEEDS_ACCOUNTS = "needs visitor accounts, which this site doesn't have yet";

export interface RuleCheckContext {
  operation: RuleOperation;
  collection: AppCollection;
}

/**
 * Problems with a parsed rule, as plain sentences the AI fixes like build errors (empty when fine). DY1 limits:
 * reads (`list`, `view`) may filter on public fields; writes are `owner` or `false`, because visitors can't add or
 * change records until visitor accounts ship.
 */
export function checkRule(expr: RuleExpr, context: RuleCheckContext): string[] {
  try {
    if (
      context.collection.kind !== 'user-data' &&
      context.operation !== 'list' &&
      context.operation !== 'view'
    ) {
      const allowed = expr.kind === 'owner' || (expr.kind === 'literal' && expr.value === false);
      if (!allowed) {
        throw new RuleCheckError(
          `The ${context.operation} rule must be owner or false: visitors can't ${context.operation} records until visitor accounts exist`,
        );
      }
      return [];
    }
    if (typeOf(expr, context.collection) !== 'boolean') {
      throw new RuleCheckError('A rule must be true or false, for example active == true');
    }
    return [];
  } catch (error) {
    if (error instanceof RuleCheckError) {
      return [error.message];
    }
    throw error;
  }
}

function typeOf(expr: RuleExpr, collection: AppCollection): Typed {
  switch (expr.kind) {
    case 'literal':
      return expr.value === null
        ? 'null'
        : typeof expr.value === 'string'
          ? 'text'
          : typeof expr.value === 'number'
            ? 'number'
            : 'boolean';
    case 'now':
      return 'datetime';
    case 'owner':
      return 'boolean';
    case 'field':
      return resolveRuleField(collection, expr.name).valueClass;
    case 'auth':
      if (collection.kind !== 'user-data') throw new RuleCheckError(`auth ${NEEDS_ACCOUNTS}`);
      if (expr.path.length === 0) return 'boolean';
      if (expr.path.length === 1 && ['id', 'role'].includes(expr.path[0]!)) return 'text';
      throw new RuleCheckError(
        `Only auth.id and auth.role are available, not auth.${expr.path.join('.')}`,
      );
    case 'signedIn':
      if (collection.kind === 'user-data') return 'boolean';
      throw new RuleCheckError(`signedIn ${NEEDS_ACCOUNTS}`);
    case 'data':
      if (collection.kind === 'user-data') {
        if (isBuiltInColumn(collection, expr.name))
          throw new RuleCheckError(
            `data.${expr.name}: the platform sets ${expr.name}, so a write never sends it. Use ${expr.name} itself (createdBy == auth.id)`,
          );
        return resolveRuleField(collection, expr.name).valueClass;
      }
      throw new RuleCheckError(`data.${expr.name} ${NEEDS_ACCOUNTS}`);
    case 'call': {
      if (collection.kind !== 'user-data')
        throw new RuleCheckError(`${expr.name}() ${NEEDS_ACCOUNTS}`);
      if (
        expr.name === 'role' &&
        expr.args.length === 1 &&
        expr.args[0]?.kind === 'literal' &&
        typeof expr.args[0].value === 'string'
      )
        return 'boolean';
      if (
        expr.name === 'changed' &&
        expr.args.length === 1 &&
        expr.args[0]?.kind === 'literal' &&
        typeof expr.args[0].value === 'string' &&
        collection.fields[expr.args[0].value]
      )
        return 'boolean';
      if (
        expr.name === 'exists' &&
        expr.args.length >= 3 &&
        expr.args.length % 2 === 1 &&
        expr.args[0]?.kind === 'literal' &&
        typeof expr.args[0].value === 'string' &&
        expr.args
          .slice(1)
          .every((arg, i) =>
            i % 2
              ? typeof typeOf(arg, collection) === 'string'
              : arg.kind === 'literal' &&
                typeof arg.value === 'string' &&
                /^[a-z][a-zA-Z0-9]{0,39}$/.test(arg.value),
          )
      )
        return 'boolean';
      throw new RuleCheckError(
        'Invalid role(), changed() or exists(collection, field, value, ...) rule',
      );
    }
    case 'list':
      throw new RuleCheckError(
        "A list can only follow \"in\", for example category in ['rings', 'necklaces']",
      );
    case 'not':
      if (typeOf(expr.expr, collection) !== 'boolean') {
        throw new RuleCheckError('! must be followed by something true or false');
      }
      return 'boolean';
    case 'and':
    case 'or': {
      const op = expr.kind === 'and' ? '&&' : '||';
      expectBoolean(expr.left, collection, op);
      expectBoolean(expr.right, collection, op);
      return 'boolean';
    }
    case 'compare': {
      const left = typeOf(expr.left, collection);
      const right = typeOf(expr.right, collection);
      if (typeof left === 'object' || typeof right === 'object') {
        throw new RuleCheckError('Lists can only be used with "in"');
      }
      if (expr.op === '==' || expr.op === '!=') {
        if (left === 'null' && right === 'null') {
          throw new RuleCheckError('Compare a field with null, for example category == null');
        }
        if (left !== right && left !== 'null' && right !== 'null') {
          throw new RuleCheckError(`Can't compare ${left} with ${right} (${expr.op})`);
        }
        return 'boolean';
      }
      if (left !== right || (left !== 'number' && left !== 'datetime')) {
        throw new RuleCheckError(`${expr.op} compares two numbers or two dates`);
      }
      return 'boolean';
    }
    case 'in': {
      if (expr.left.kind !== 'field') {
        throw new RuleCheckError("Write <field> in [values], for example category in ['rings']");
      }
      const left = typeOf(expr.left, collection);
      if (left !== 'text' && left !== 'number') {
        throw new RuleCheckError('"in" works on text and number fields');
      }
      if (expr.right.kind !== 'list') {
        throw new RuleCheckError(
          "\"in\" needs a list after it, for example ['rings', 'necklaces']",
        );
      }
      if (expr.right.items.length === 0) {
        throw new RuleCheckError('The list after "in" is empty');
      }
      for (const item of expr.right.items) {
        if (item.kind !== 'literal' || item.value === null || typeOf(item, collection) !== left) {
          throw new RuleCheckError(
            `Every value in the list must be ${left === 'text' ? 'text' : 'a number'}`,
          );
        }
      }
      return 'boolean';
    }
    default:
      throw new RuleCheckError('Unknown rule part');
  }
}

function expectBoolean(expr: RuleExpr, collection: AppCollection, op: string): void {
  if (typeOf(expr, collection) !== 'boolean') {
    throw new RuleCheckError(`Both sides of ${op} must be true or false`);
  }
}
