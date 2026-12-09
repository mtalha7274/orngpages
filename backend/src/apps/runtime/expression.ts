import type { AppExpression } from '@repo/shared/app';

export function boundedValue<T>(value: T): T {
  const pending: unknown[] = [value];
  let nodes = 0,
    bytes = 0;
  while (pending.length) {
    if (++nodes > 4000) throw new Error('Expression value is too complex');
    const item = pending.pop();
    if (typeof item === 'string') bytes += item.length;
    if (typeof item === 'number' && !Number.isFinite(item))
      throw new Error('Expression number must be finite');
    if (bytes > 100_000) throw new Error('Expression value is too large');
    if (item && typeof item === 'object') pending.push(...Object.values(item));
  }
  return value;
}

/** Pure, bounded expressions. No eval, arbitrary property traversal, prototypes or executable source. */
export function expression(
  value: AppExpression | undefined,
  scope: Record<string, unknown>,
  depth = 0,
): unknown {
  if (depth > 20) throw new Error('Expression is too deep');
  const next = (v: AppExpression) => expression(v, scope, depth + 1);
  if (Array.isArray(value)) return boundedValue(value.map(next));
  if (!value || typeof value !== 'object') return value;
  if ('$ref' in value) {
    if (typeof value.$ref !== 'string') throw new Error('Reference must be text');
    const path = value.$ref.split('.');
    if (path.some((part) => ['__proto__', 'prototype', 'constructor'].includes(part)))
      throw new Error('Invalid reference');
    return boundedValue(
      path.reduce<unknown>(
        (v, key) =>
          v && typeof v === 'object' && Object.hasOwn(v, key)
            ? (v as Record<string, unknown>)[key]
            : undefined,
        scope,
      ),
    );
  }
  if ('$op' in value) {
    if (typeof value.$op !== 'string') throw new Error('Operation must be text');
    const args = boundedValue(Array.isArray(value.args) ? value.args.map(next) : []);
    const [a, b] = args;
    switch (value.$op) {
      case 'eq':
        return JSON.stringify(a) === JSON.stringify(b);
      case 'ne':
        return JSON.stringify(a) !== JSON.stringify(b);
      case 'and':
        return args.every(Boolean);
      case 'or':
        return args.some(Boolean);
      case 'not':
        return !a;
      case 'add':
        return boundedValue(Number(a) + Number(b));
      case 'subtract':
        return boundedValue(Number(a) - Number(b));
      case 'multiply':
        return boundedValue(Number(a) * Number(b));
      case 'gt':
        return Number(a) > Number(b);
      case 'gte':
        return Number(a) >= Number(b);
      case 'lt':
        return Number(a) < Number(b);
      case 'lte':
        return Number(a) <= Number(b);
      case 'length':
        return Array.isArray(a) || typeof a === 'string' ? a.length : 0;
      case 'concat':
        return args.map(String).join('');
      case 'coalesce':
        return args.find((v) => v !== null && v !== undefined);
      case 'sort':
        return Array.isArray(a) ? [...a].map(String).toSorted() : [];
      case 'contains':
        return Array.isArray(a) ? a.includes(b) : typeof a === 'string' && a.includes(String(b));
      default:
        throw new Error(`Unknown expression operation: ${value.$op}`);
    }
  }
  return boundedValue(Object.fromEntries(Object.entries(value).map(([key, v]) => [key, next(v)])));
}
