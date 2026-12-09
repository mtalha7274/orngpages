import type { AppCollection } from '../schema';
import { checkRule, type RuleOperation } from './check';
import {
  type CompiledRule,
  compileRuleToSql,
  type CompileOptions,
  type RuleCaller,
} from './compile-sql';
import { parseRule, type RuleExpr } from './parse';

export * from './check';
export * from './compile-sql';
export * from './evaluate';
export * from './parse';

/** Parse and check a rule from a published schema; throws on a rule the build gate would have refused. */
export function loadRule(
  source: string,
  operation: RuleOperation,
  collection: AppCollection,
): RuleExpr {
  const expr = parseRule(source);
  const problems = checkRule(expr, { operation, collection });
  if (problems.length > 0) {
    throw new Error(`Invalid ${operation} rule "${source}": ${problems[0]}`);
  }
  return expr;
}

export function compileRule(
  source: string,
  operation: RuleOperation,
  collection: AppCollection,
  caller: RuleCaller,
  options?: CompileOptions,
): CompiledRule {
  return compileRuleToSql(loadRule(source, operation, collection), collection, caller, options);
}
