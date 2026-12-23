import { as, fields, kindOf, list, nameOf, text, walk } from './sql-ast';

/** Who a rule plainly lets in: everyone, every signed-in visitor, or it depends on the row or the person. */
export type Openness = 'everyone' | 'signed-in' | 'depends';

export function opennessOf(expression: unknown): Openness {
  const found = kindOf(expression);
  if (!found) return 'depends';
  const { kind, node } = found;
  if (kind === 'A_Const') return fields(node.boolval).boolval === true ? 'everyone' : 'depends';
  if (kind === 'TypeCast') return opennessOf(node.arg);
  if (kind === 'NullTest' && node.nulltesttype === 'IS_NOT_NULL' && callOf(node.arg) === 'uid')
    return 'signed-in';
  if (kind === 'A_Expr' && nameOf(node.name).name === '=') {
    const sides = [bare(node.lexpr), bare(node.rexpr)];
    const word = sides.map((side) => text(fields(as(side, 'A_Const').sval).sval)).find(Boolean);
    // Which bucket a file is in says nothing about who asks.
    if (sides.some((side) => columnOf(side) === 'bucket_id') && word !== undefined)
      return 'everyone';
    if (sides.some((side) => callOf(side) === 'role') && word === 'authenticated')
      return 'signed-in';
    if (sides.every((side) => kindOf(side)?.kind === 'A_Const')) return 'everyone';
  }
  if (kind === 'BoolExpr') {
    const parts = new Set(list(node.args).map(opennessOf));
    if (node.boolop === 'OR_EXPR') {
      if (parts.has('everyone')) return 'everyone';
      return parts.has('signed-in') ? 'signed-in' : 'depends';
    }
    if (node.boolop === 'AND_EXPR') {
      if (parts.has('depends')) return 'depends';
      return parts.has('signed-in') ? 'signed-in' : 'everyone';
    }
  }
  return 'depends';
}

/** Without its casts: Postgres writes a rule back as `(role() = 'authenticated'::text)`. */
export function bare(value: unknown): unknown {
  return kindOf(value)?.kind === 'TypeCast' ? bare(as(value, 'TypeCast').arg) : value;
}

/** The `auth` function an expression is, through `(select …)`: `auth.uid()` gives `uid`. */
export function callOf(value: unknown): string | null {
  const found = kindOf(value);
  if (found?.kind === 'FuncCall') {
    const { schema, name } = nameOf(found.node.funcname);
    return schema === 'auth' ? name : null;
  }
  if (found?.kind === 'SubLink') {
    const [target] = list(as(found.node.subselect, 'SelectStmt').targetList);
    return callOf(as(target, 'ResTarget').val);
  }
  return null;
}

/**
 * The one value a condition surely ties a column to: `bucket_id = 'photos'`, alone or with more after `and`. Null for
 * anything looser.
 */
export function constantFor(expression: unknown, column: string): string | null {
  const found = kindOf(expression);
  if (found?.kind === 'BoolExpr' && found.node.boolop === 'AND_EXPR') {
    for (const part of list(found.node.args)) {
      const value = constantFor(part, column);
      if (value !== null) return value;
    }
    return null;
  }
  if (found?.kind !== 'A_Expr' || nameOf(found.node.name).name !== '=') return null;
  const sides = [bare(found.node.lexpr), bare(found.node.rexpr)];
  if (!sides.some((side) => columnOf(side) === column)) return null;
  return sides.map((side) => text(fields(as(side, 'A_Const').sval).sval)).find(Boolean) ?? null;
}

export function columnOf(value: unknown): string | null {
  const found = kindOf(value);
  return found?.kind === 'ColumnRef' ? nameOf(found.node.fields).name : null;
}

/** Whether it looks at who is asking: a sign-in function, a request setting, or a function of the project's own. `own`: their names,
 * for a rule Postgres wrote back, which leaves out `public.`. */
export function asksWho(expression: unknown, own: ReadonlySet<string> = new Set()): boolean {
  let found = false;
  walk(expression, (kind, node) => {
    if (kind !== 'FuncCall') return;
    const { schema, name } = nameOf(node.funcname);
    if (schema === 'auth' || schema === 'public' || schema === 'private') found = true;
    if (name === 'current_setting' || (schema === '' && own.has(name))) found = true;
  });
  return found;
}
