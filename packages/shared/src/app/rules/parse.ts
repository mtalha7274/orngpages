/**
 * DYNAMIC-SITES-PLAN §4.2: the rule language. Small, never JavaScript, parsed here and compiled by our own code to SQL
 * (`compile-sql.ts`) and to an in-memory check (`evaluate.ts`).
 *
 * The whole grammar is parsed now, so `app/schema.json` never changes shape; the caller parts (`auth`, `signedIn`,
 * `role()`) and writes (`data.<field>`, `changed()`, `exists()`) are rejected by `check.ts` until visitor accounts ship.
 */

export type CompareOp = '==' | '!=' | '<' | '<=' | '>' | '>=';

export type RuleLiteral = string | number | boolean | null;

export type RuleExpr =
  | { kind: 'literal'; value: RuleLiteral }
  | { kind: 'now' }
  | { kind: 'list'; items: RuleExpr[] }
  /** `record.price` or the short form `price`. */
  | { kind: 'field'; name: string }
  /** The `owner` shortcut: true only for the site's owner. */
  | { kind: 'owner' }
  /** `auth`, `auth.id`, `auth.role` (visitor accounts). */
  | { kind: 'auth'; path: string[] }
  | { kind: 'signedIn' }
  /** `data.<field>`: the incoming value on a write (visitor accounts). */
  | { kind: 'data'; name: string }
  /** `role('staff')`, `changed('status')`, `exists('members', …)` (visitor accounts). */
  | { kind: 'call'; name: string; args: RuleExpr[] }
  | { kind: 'not'; expr: RuleExpr }
  | { kind: 'and'; left: RuleExpr; right: RuleExpr }
  | { kind: 'or'; left: RuleExpr; right: RuleExpr }
  | { kind: 'compare'; op: CompareOp; left: RuleExpr; right: RuleExpr }
  | { kind: 'in'; left: RuleExpr; right: RuleExpr };

export const MAX_RULE_LENGTH = 500;
const MAX_DEPTH = 20;
const MAX_LIST_ITEMS = 50;
const CALLS = new Set(['role', 'changed', 'exists']);

export class RuleSyntaxError extends Error {
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(message);
    this.name = 'RuleSyntaxError';
  }
}

type Token =
  | { type: 'string'; value: string; pos: number }
  | { type: 'number'; value: number; pos: number }
  | { type: 'ident'; value: string; pos: number }
  | { type: 'op'; value: string; pos: number }
  | { type: 'end'; pos: number };

const OPERATORS = ['==', '!=', '<=', '>=', '&&', '||', '<', '>', '!', '(', ')', '[', ']', ',', '.'];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const start = i;
      let value = '';
      i += 1;
      while (i < source.length && source[i] !== ch) {
        if (source[i] === '\\' && i + 1 < source.length) {
          i += 1;
        }
        value += source[i];
        i += 1;
      }
      if (i >= source.length) {
        throw new RuleSyntaxError('This text is missing its closing quote', start);
      }
      i += 1;
      tokens.push({ type: 'string', value, pos: start });
      continue;
    }
    const number = /^-?\d+(?:\.\d+)?/.exec(source.slice(i));
    if (number && (ch !== '-' || !endsValue(tokens))) {
      tokens.push({ type: 'number', value: Number(number[0]), pos: i });
      i += number[0].length;
      continue;
    }
    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
    if (ident) {
      tokens.push({ type: 'ident', value: ident[0], pos: i });
      i += ident[0].length;
      continue;
    }
    const op = OPERATORS.find((candidate) => source.startsWith(candidate, i));
    if (op) {
      tokens.push({ type: 'op', value: op, pos: i });
      i += op.length;
      continue;
    }
    if (ch === '=') {
      throw new RuleSyntaxError('Use == to compare', i);
    }
    throw new RuleSyntaxError(`Unexpected "${ch}"`, i);
  }
  tokens.push({ type: 'end', pos: source.length });
  return tokens;
}

/** `a -1` is a subtraction attempt, not a negative number; we have no arithmetic, so only allow `-` at a value's start. */
function endsValue(tokens: Token[]): boolean {
  const last = tokens.at(-1);
  return (
    last !== undefined &&
    (last.type === 'number' ||
      last.type === 'string' ||
      last.type === 'ident' ||
      (last.type === 'op' && (last.value === ')' || last.value === ']')))
  );
}

class Parser {
  private index = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): RuleExpr {
    const expr = this.or();
    const next = this.peek();
    if (next.type !== 'end') {
      throw new RuleSyntaxError(`Unexpected ${describe(next)}`, next.pos);
    }
    return expr;
  }

  private peek(): Token {
    return this.tokens[this.index]!;
  }

  private next(): Token {
    const token = this.tokens[this.index]!;
    if (token.type !== 'end') {
      this.index += 1;
    }
    return token;
  }

  private isOp(value: string): boolean {
    const token = this.peek();
    return token.type === 'op' && token.value === value;
  }

  private expectOp(value: string): void {
    const token = this.next();
    if (token.type !== 'op' || token.value !== value) {
      throw new RuleSyntaxError(`Expected "${value}" but found ${describe(token)}`, token.pos);
    }
  }

  private nested<T>(run: () => T): T {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) {
      throw new RuleSyntaxError('This rule is nested too deeply', this.peek().pos);
    }
    try {
      return run();
    } finally {
      this.depth -= 1;
    }
  }

  private or(): RuleExpr {
    let left = this.and();
    while (this.isOp('||')) {
      this.next();
      left = { kind: 'or', left, right: this.and() };
    }
    return left;
  }

  private and(): RuleExpr {
    let left = this.not();
    while (this.isOp('&&')) {
      this.next();
      left = { kind: 'and', left, right: this.not() };
    }
    return left;
  }

  private not(): RuleExpr {
    if (this.isOp('!')) {
      this.next();
      return this.nested(() => ({ kind: 'not', expr: this.not() }));
    }
    return this.comparison();
  }

  private comparison(): RuleExpr {
    const left = this.primary();
    const token = this.peek();
    if (token.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(token.value)) {
      this.next();
      return { kind: 'compare', op: token.value as CompareOp, left, right: this.primary() };
    }
    if (token.type === 'ident' && token.value === 'in') {
      this.next();
      return { kind: 'in', left, right: this.primary() };
    }
    return left;
  }

  private primary(): RuleExpr {
    const token = this.next();
    if (token.type === 'string' || token.type === 'number') {
      return { kind: 'literal', value: token.value };
    }
    if (token.type === 'op' && token.value === '(') {
      const expr = this.nested(() => this.or());
      this.expectOp(')');
      return expr;
    }
    if (token.type === 'op' && token.value === '[') {
      const items: RuleExpr[] = [];
      if (!this.isOp(']')) {
        do {
          items.push(this.nested(() => this.primary()));
          if (items.length > MAX_LIST_ITEMS) {
            throw new RuleSyntaxError(
              `A list can have at most ${MAX_LIST_ITEMS} values`,
              token.pos,
            );
          }
        } while (this.isOp(',') && this.next());
      }
      this.expectOp(']');
      return { kind: 'list', items };
    }
    if (token.type === 'ident') {
      return this.identifier(token.value, token.pos);
    }
    throw new RuleSyntaxError(`Expected a value but found ${describe(token)}`, token.pos);
  }

  private identifier(name: string, pos: number): RuleExpr {
    switch (name) {
      case 'true':
        return { kind: 'literal', value: true };
      case 'false':
        return { kind: 'literal', value: false };
      case 'null':
        return { kind: 'literal', value: null };
      case 'now':
        return { kind: 'now' };
      case 'owner':
        return { kind: 'owner' };
      case 'signedIn':
        return { kind: 'signedIn' };
      case 'in':
        throw new RuleSyntaxError('"in" needs a value before it', pos);
      case 'auth':
        return { kind: 'auth', path: this.path() };
      case 'record':
      case 'data': {
        const path = this.path();
        if (path.length !== 1) {
          throw new RuleSyntaxError(`Write ${name}.<field>, for example ${name}.price`, pos);
        }
        return name === 'record'
          ? { kind: 'field', name: path[0]! }
          : { kind: 'data', name: path[0]! };
      }
    }
    if (this.isOp('(')) {
      if (!CALLS.has(name)) {
        throw new RuleSyntaxError(`Unknown function ${name}()`, pos);
      }
      this.next();
      const args: RuleExpr[] = [];
      if (!this.isOp(')')) {
        do {
          args.push(this.nested(() => this.or()));
        } while (this.isOp(',') && this.next());
      }
      this.expectOp(')');
      return { kind: 'call', name, args };
    }
    if (this.isOp('.')) {
      throw new RuleSyntaxError(
        `Fields are written record.<field> or just <field>, not ${name}.… (the signed-in person's id is auth.id, a value being saved is data.<field>)`,
        pos,
      );
    }
    return { kind: 'field', name };
  }

  private path(): string[] {
    const path: string[] = [];
    while (this.isOp('.')) {
      this.next();
      const part = this.next();
      if (part.type !== 'ident') {
        throw new RuleSyntaxError(
          `Expected a name after "." but found ${describe(part)}`,
          part.pos,
        );
      }
      path.push(part.value);
    }
    return path;
  }
}

function describe(token: Token): string {
  switch (token.type) {
    case 'end':
      return 'the end of the rule';
    case 'string':
      return `'${token.value}'`;
    default:
      return `"${token.value}"`;
  }
}

export function parseRule(source: string): RuleExpr {
  if (source.length > MAX_RULE_LENGTH) {
    throw new RuleSyntaxError(
      `A rule can be at most ${MAX_RULE_LENGTH} characters`,
      MAX_RULE_LENGTH,
    );
  }
  if (source.trim() === '') {
    throw new RuleSyntaxError('The rule is empty', 0);
  }
  return new Parser(tokenize(source)).parse();
}

/** Where the string literal that starts at `start` ends (one past its closing quote). */
function stringEnd(source: string, start: number): number {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length && source[i] !== quote) {
    i += source[i] === '\\' ? 2 : 1;
  }
  return i + 1;
}

/** Each `exists(...)` call in `tokens`: its target collection's token and its arguments, split on top-level commas. */
function existsCalls(tokens: Token[]): { target: Token & { type: 'string' }; args: Token[][] }[] {
  const calls: { target: Token & { type: 'string' }; args: Token[][] }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    const open = tokens[i + 1];
    if (
      token.type !== 'ident' ||
      token.value !== 'exists' ||
      open?.type !== 'op' ||
      open.value !== '('
    ) {
      continue;
    }
    const args: Token[][] = [[]];
    let depth = 0;
    for (let j = i + 2; j < tokens.length; j += 1) {
      const part = tokens[j]!;
      if (part.type === 'end') break;
      if (part.type === 'op' && (part.value === '(' || part.value === '[')) depth += 1;
      if (part.type === 'op' && (part.value === ')' || part.value === ']')) {
        if (depth === 0) break;
        depth -= 1;
      }
      if (part.type === 'op' && part.value === ',' && depth === 0) {
        args.push([]);
        continue;
      }
      args.at(-1)!.push(part);
    }
    const target = args[0]?.length === 1 ? args[0][0]! : null;
    if (target?.type === 'string') {
      calls.push({ target, args });
    }
  }
  return calls;
}

function tokensOf(source: string): Token[] | null {
  try {
    return tokenize(source);
  } catch {
    return null;
  }
}

function applyEdits(source: string, edits: { start: number; end: number; text: string }[]): string {
  let out = source;
  for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

/**
 * BUILDER-ENHANCEMENTS J7: the field names inside `exists(target, field, value, …)` calls renamed where `rename`
 * says so (`exists('matches', 'matchId', …)` → `'id'`), the rest of the rule kept exactly as written. A rule that
 * doesn't tokenize comes back unchanged (the checker reports it).
 */
export function renameExistsFields(
  source: string,
  rename: (target: string, field: string) => string | null,
): string {
  const tokens = tokensOf(source);
  if (!tokens) {
    return source;
  }
  const edits: { start: number; end: number; text: string }[] = [];
  for (const { target, args } of existsCalls(tokens)) {
    for (let k = 1; k < args.length; k += 2) {
      const field = args[k];
      if (field?.length !== 1 || field[0]!.type !== 'string') continue;
      const literal = field[0]!;
      if (literal.type !== 'string') continue;
      const renamed = rename(target.value, literal.value);
      if (renamed && renamed !== literal.value) {
        edits.push({
          start: literal.pos,
          end: stringEnd(source, literal.pos),
          text: `'${renamed}'`,
        });
      }
    }
  }
  return applyEdits(source, edits);
}

/**
 * BUILD-REVIEW (the dating test's `exists('matches', 'matchId', 'aId', auth.id)`): an `exists()` whose first field is
 * named without a value, meaning "the target record this record's `matchId` points at". `link(target, field)` gives
 * the value that field stands for in this rule (`matchId`, or `data.matchId` in a create rule), or null when it can't
 * be read that way; the call becomes `exists('matches', 'id', matchId, 'aId', auth.id)`. Calls with field and value in
 * pairs are left alone.
 */
export function fixExistsLinks(
  source: string,
  link: (target: string, field: string) => string | null,
): string {
  const tokens = tokensOf(source);
  if (!tokens) {
    return source;
  }
  const edits: { start: number; end: number; text: string }[] = [];
  for (const { target, args } of existsCalls(tokens)) {
    // exists(target, field, value, …) has an odd number of arguments; the short form has one too few.
    if (args.length % 2 === 1 || args.length < 4) continue;
    const first = args[1];
    if (first?.length !== 1 || first[0]!.type !== 'string') continue;
    const literal = first[0]!;
    if (literal.type !== 'string') continue;
    const value = link(target.value, literal.value);
    if (value) {
      edits.push({
        start: literal.pos,
        end: stringEnd(source, literal.pos),
        text: `'id', ${value}`,
      });
    }
  }
  return applyEdits(source, edits);
}

const isIdent = (token: Token | undefined, value?: string): token is Token & { type: 'ident' } =>
  token?.type === 'ident' && (value === undefined || token.value === value);
const isOp = (token: Token | undefined, ...values: string[]): token is Token & { type: 'op' } =>
  token?.type === 'op' && values.includes(token.value);

/** Firebase and JavaScript habits in a rule, and what they are in ours. */
const FOREIGN_PATHS: { path: string[]; to: string }[] = [
  { path: ['request', 'auth', 'uid'], to: 'auth.id' },
  { path: ['request', 'auth', 'id'], to: 'auth.id' },
  { path: ['request', 'auth', 'token', 'role'], to: 'auth.role' },
  { path: ['request', 'auth'], to: 'auth' },
  { path: ['request', 'time'], to: 'now' },
  { path: ['request', 'resource', 'data'], to: 'data' },
  { path: ['resource', 'data'], to: 'record' },
  { path: ['auth', 'uid'], to: 'auth.id' },
  { path: ['auth', 'userId'], to: 'auth.id' },
  { path: ['user', 'id'], to: 'auth.id' },
];

/**
 * BUILD-REVIEW (J12 mistake `rule-request-auth-uid`): what a model brings from Firebase or JavaScript, written the way
 * our rules say it: `request.auth.uid` → `auth.id`, `request.resource.data.x` → `data.x`, `resource.data.x` → `x`,
 * `request.time` → `now`, `===` → `==`, `!==` → `!=`. The same meaning, so a safe fix; anything else is left for the
 * checker to report.
 */
export function fixForeignRuleSyntax(source: string): string {
  // `===` doesn't tokenize (a lone `=` is an error), so it's fixed in the text first, outside quoted strings.
  let text = '';
  for (let i = 0; i < source.length;) {
    const ch = source[i]!;
    if (ch === "'" || ch === '"') {
      const end = stringEnd(source, i);
      text += source.slice(i, end);
      i = end;
    } else if ((ch === '=' || ch === '!') && source.startsWith('==', i + 1)) {
      text += `${ch}=`;
      i += 3;
    } else {
      text += ch;
      i += 1;
    }
  }
  const tokens = tokensOf(text);
  if (!tokens) {
    return text;
  }
  const edits: { start: number; end: number; text: string }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const at = i;
    const first = tokens[at];
    if (!isIdent(first) || isOp(tokens[at - 1], '.')) {
      continue;
    }
    const match: { path: string[]; to: string } | undefined = FOREIGN_PATHS.find(({ path }) =>
      path.every(
        (part, k) =>
          isIdent(tokens[at + k * 2], part) && (k === 0 || isOp(tokens[at + k * 2 - 1], '.')),
      ),
    );
    // `request.auth != null` (or `auth != null`) is whether someone is signed in.
    const signedInAt: number = match?.to === 'auth' ? at + match.path.length * 2 - 1 : at + 1;
    const compare = tokens[signedInAt];
    const nothing = tokens[signedInAt + 1];
    if (
      (match?.to === 'auth' || first.value === 'auth') &&
      isOp(compare, '!=', '==') &&
      isIdent(nothing, 'null')
    ) {
      edits.push({
        start: first.pos,
        end: nothing.pos + nothing.value.length,
        text: compare.value === '!=' ? 'signedIn' : '!signedIn',
      });
      i = signedInAt + 1;
      continue;
    }
    if (!match) continue;
    const last = tokens[at + (match.path.length - 1) * 2]!;
    let to = match.to;
    let end = last.pos + (isIdent(last) ? last.value.length : 0);
    // `resource.data.price` is the record's own `price`: no prefix.
    if (to === 'record') {
      const field = tokens[at + match.path.length * 2];
      if (!isOp(tokens[at + match.path.length * 2 - 1], '.') || !isIdent(field)) continue;
      to = field.value;
      end = field.pos + field.value.length;
    }
    edits.push({ start: first.pos, end, text: to });
    i += match.path.length * 2 - 2;
  }
  return applyEdits(text, edits);
}
