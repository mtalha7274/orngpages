import { posix } from 'node:path';
import { LAYOUT_PATH } from '@repo/shared';
import { parseSync } from 'oxc-parser';
import { SiteEditError } from './tools/site-edits';

/**
 * EDIT-MODE-PLAN E1.5: finds the JSX behind something the owner tapped in the preview. The preview stamps every
 * element with where it was written (`src/sections/Hero.tsx:42:7`, 1-based line and UTF-16 column, from esbuild's
 * `jsxDev`), and this parses the file to get that exact element, so it can be removed or edited without guessing
 * from text.
 */

export interface AstNode {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

export interface SourceRef {
  path: string;
  line: number;
  column: number;
}

const STALE = 'This part of the page just changed. Tap it again and redo your change.';

export function parseSourceRef(ref: string): SourceRef | null {
  const match = /^(.+):(\d+):(\d+)$/.exec(ref);
  return match ? { path: match[1]!, line: Number(match[2]), column: Number(match[3]) } : null;
}

function isNode(value: unknown): value is AstNode {
  return typeof value === 'object' && value !== null && typeof (value as AstNode).type === 'string';
}

function children(node: AstNode): AstNode[] {
  const result: AstNode[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent') {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          result.push(item);
        }
      }
    } else if (isNode(value)) {
      result.push(value);
    }
  }
  return result;
}

/** Depth-first search; `visit` gets each node with its ancestors (root first). */
export function walk(
  root: AstNode,
  visit: (node: AstNode, ancestors: AstNode[]) => boolean | void,
): void {
  const stack: AstNode[] = [];
  const go = (node: AstNode): boolean => {
    if (visit(node, stack) === true) {
      return true;
    }
    stack.push(node);
    for (const child of children(node)) {
      if (go(child)) {
        return true;
      }
    }
    stack.pop();
    return false;
  };
  go(root);
}

export function parse(path: string, source: string): AstNode {
  const result = parseSync(path, source, { lang: path.endsWith('.ts') ? 'ts' : 'tsx' });
  if (result.errors.length > 0) {
    throw new SiteEditError("The section's code couldn't be read.");
  }
  return result.program as unknown as AstNode;
}

const WRAPPERS = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
]);

function unwrap(node: AstNode | null | undefined): AstNode | null {
  let current = node ?? null;
  while (current && WRAPPERS.has(current.type)) {
    current = current.expression as AstNode;
  }
  return current;
}

function jsxName(element: AstNode): string {
  const name = (element.openingElement as AstNode).name as AstNode;
  if (name.type === 'JSXIdentifier') {
    return name.name as string;
  }
  if (name.type === 'JSXMemberExpression') {
    return `${jsxName({ openingElement: { name: name.object } } as unknown as AstNode)}.${(name.property as AstNode).name as string}`;
  }
  return '';
}

export function offsetOf(source: string, line: number, column: number): number {
  let offset = 0;
  for (let current = 1; current < line; current += 1) {
    const next = source.indexOf('\n', offset);
    if (next === -1) {
      return -1;
    }
    offset = next + 1;
  }
  return offset + column - 1;
}

interface Located {
  program: AstNode;
  element: AstNode;
  /** Root first; the last one is the element's parent. */
  ancestors: AstNode[];
}

function find(program: AstNode, predicate: (node: AstNode) => boolean): Located | null {
  let found: Located | null = null;
  walk(program, (node, ancestors) => {
    if (node.type === 'JSXElement' && predicate(node)) {
      found = { program, element: node, ancestors: [...ancestors] };
      return true;
    }
    return false;
  });
  return found;
}

/** The element written at `ref`, checked against the tag the preview saw (a component like `<LeadForm>` renders a
 * different tag, so components match any tag). `null` when the file changed since the preview rendered. */
export function locateElement(source: string, ref: SourceRef, tag: string): Located | null {
  const offset = offsetOf(source, ref.line, ref.column);
  if (offset < 0) {
    return null;
  }
  const located = find(parse(ref.path, source), (node) => node.start === offset);
  if (!located) {
    return null;
  }
  const name = jsxName(located.element);
  const isHost = /^[a-z]/.test(name);
  return !isHost || name === tag.toLowerCase() ? located : null;
}

/** [start, end) of the element at `ref`, or `null` if it can't be found (E3.2 narrows text edits to it). */
export function elementRange(source: string, ref: SourceRef): [number, number] | null {
  try {
    const offset = offsetOf(source, ref.line, ref.column);
    const located = find(parse(ref.path, source), (node) => node.start === offset);
    return located ? [located.element.start, located.element.end] : null;
  } catch {
    return null;
  }
}

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

function isReturnRoot(fn: AstNode, element: AstNode): boolean {
  const body = fn.body as AstNode;
  if (body.type !== 'BlockStatement' && body.type !== 'FunctionBody') {
    return unwrap(body) === element;
  }
  return ((body.body as AstNode[]) ?? []).some(
    (statement) =>
      statement.type === 'ReturnStatement' && unwrap(statement.argument as AstNode) === element,
  );
}

type Context =
  | { kind: 'plain' }
  | { kind: 'map-root'; call: AstNode }
  | { kind: 'in-map' }
  | { kind: 'component-root'; name: string | null };

/** Whether the element is the item a `.map(...)` renders, inside one, or the whole output of a component. */
function contextOf({ element, ancestors }: Located): Context {
  let inMap = false;
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const fn = ancestors[index]!;
    if (!FUNCTIONS.has(fn.type)) {
      continue;
    }
    const call = ancestors[index - 1];
    const callee = call?.type === 'CallExpression' ? unwrap(call.callee as AstNode) : null;
    const isMap =
      callee?.type === 'MemberExpression' &&
      (callee.property as AstNode).type === 'Identifier' &&
      (callee.property as AstNode).name === 'map' &&
      (call!.arguments as AstNode[])[0] === fn;
    if (isMap) {
      if (!inMap && isReturnRoot(fn, element)) {
        return { kind: 'map-root', call: call! };
      }
      inMap = true;
      continue;
    }
    if (inMap) {
      return { kind: 'in-map' };
    }
    if (isReturnRoot(fn, element)) {
      const holder = ancestors[index - 1];
      const name =
        fn.type === 'FunctionDeclaration'
          ? (((fn.id as AstNode | null)?.name as string | undefined) ?? null)
          : holder?.type === 'VariableDeclarator'
            ? (((holder.id as AstNode).name as string | undefined) ?? null)
            : null;
      return { kind: 'component-root', name };
    }
    return { kind: 'plain' };
  }
  return inMap ? { kind: 'in-map' } : { kind: 'plain' };
}

function cut(source: string, start: number, end: number, replacement = ''): string {
  return source.slice(0, start) + replacement + source.slice(end);
}

/** Removes an element in place: dropped from JSX children, `null` anywhere an expression is needed. */
function removeInPlace(source: string, { element, ancestors }: Located): string {
  let outer = element;
  let index = ancestors.length - 1;
  while (index >= 0 && WRAPPERS.has(ancestors[index]!.type)) {
    outer = ancestors[index]!;
    index -= 1;
  }
  const parent = ancestors[index];
  const inChildren = parent?.type === 'JSXElement' || parent?.type === 'JSXFragment';
  return cut(source, outer.start, outer.end, inChildren ? '' : 'null');
}

function stringLiterals(node: AstNode): string[] {
  const values: string[] = [];
  walk(node, (child) => {
    if (child.type === 'Literal' && typeof child.value === 'string') {
      values.push(child.value);
    } else if (child.type === 'TemplateElement') {
      values.push(((child.value as { cooked?: string }).cooked ?? '').trim());
    }
  });
  return values
    .map((value) => value.replace(/\s+/g, ' ').trim())
    .filter((value) => value.length > 1);
}

/** The array a `.map` runs over, when it's written in the same file. */
function mappedArray(program: AstNode, call: AstNode): AstNode | null {
  const target = unwrap((unwrap(call.callee as AstNode)!.object as AstNode) ?? null);
  if (target?.type === 'ArrayExpression') {
    return target;
  }
  if (target?.type !== 'Identifier') {
    return null;
  }
  let array: AstNode | null = null;
  walk(program, (node) => {
    if (
      node.type === 'VariableDeclarator' &&
      (node.id as AstNode).type === 'Identifier' &&
      (node.id as AstNode).name === target.name
    ) {
      const init = unwrap(node.init as AstNode | null);
      array = init?.type === 'ArrayExpression' ? init : null;
      return true;
    }
    return false;
  });
  return array;
}

function removeArrayItem(
  source: string,
  program: AstNode,
  call: AstNode,
  iteration: number | null,
  text: string | undefined,
): string {
  const array = mappedArray(program, call);
  const items = (array?.elements as (AstNode | null)[] | undefined) ?? null;
  if (!array || !items || items.some((item) => !item || item.type === 'SpreadElement')) {
    throw new SiteEditError(
      "This is one of a repeated list whose items are set up elsewhere, so it can't be removed here. Ask the AI to remove it.",
    );
  }
  const item = iteration === null ? undefined : items[iteration];
  if (!item) {
    throw new SiteEditError(STALE);
  }
  if (text) {
    const shown = text.replace(/\s+/g, ' ').trim();
    const literals = stringLiterals(item);
    if (literals.length > 0 && !literals.some((literal) => shown.includes(literal))) {
      throw new SiteEditError(STALE);
    }
  }
  const index = iteration!;
  if (index < items.length - 1) {
    return cut(source, item.start, items[index + 1]!.start);
  }
  if (index > 0) {
    return cut(source, items[index - 1]!.end, item.end);
  }
  return cut(source, item.start, item.end);
}

export interface RemoveElementInput {
  ref: SourceRef;
  tag: string;
  /** Which of the elements this JSX rendered (a `.map` item), 0-based in page order. */
  iteration: number | null;
  /** The element's text, to check a list item is the one the owner saw. */
  text?: string;
}

/** E3.1: the file's new source with the tapped element removed. A list item is removed from its array. */
export function removeElement(source: string, input: RemoveElementInput): string {
  const located = locateElement(source, input.ref, input.tag);
  if (!located) {
    throw new SiteEditError(STALE);
  }
  let target = located;
  let context = contextOf(target);
  if (context.kind === 'component-root') {
    // A small component in the same file (`<Card />` in a `.map`): remove where it's used instead.
    const name = context.name;
    const usages: Located[] = [];
    if (name) {
      walk(located.program, (node, ancestors) => {
        if (node.type === 'JSXElement' && jsxName(node) === name) {
          usages.push({ program: located.program, element: node, ancestors: [...ancestors] });
        }
      });
    }
    if (usages.length !== 1) {
      throw new SiteEditError(
        usages.length > 1
          ? "This is a building block used in several places, so it can't be removed here. Ask the AI to remove it."
          : "This can't be removed here. Ask the AI to remove it.",
      );
    }
    target = usages[0]!;
    context = contextOf(target);
    if (context.kind === 'component-root') {
      throw new SiteEditError("This can't be removed here. Ask the AI to remove it.");
    }
  }
  if (context.kind === 'map-root') {
    return removeArrayItem(source, target.program, context.call, input.iteration, input.text);
  }
  if (context.kind === 'in-map') {
    throw new SiteEditError(
      'This is part of every item in a list. Select the whole item to remove it, or ask the AI to change the list.',
    );
  }
  return removeInPlace(source, target);
}

const EXTENSIONS = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];

function importsOf(
  program: AstNode,
  file: string,
  target: string,
): { names: string[]; decl: AstNode }[] {
  const result: { names: string[]; decl: AstNode }[] = [];
  for (const node of program.body as AstNode[]) {
    if (node.type !== 'ImportDeclaration') {
      continue;
    }
    const spec = (node.source as AstNode).value as string;
    if (!spec.startsWith('.')) {
      continue;
    }
    const base = posix.normalize(posix.join(posix.dirname(file), spec));
    if (EXTENSIONS.some((extension) => base + extension === target)) {
      result.push({
        names: (node.specifiers as AstNode[]).map(
          (specifier) => (specifier.local as AstNode).name as string,
        ),
        decl: node,
      });
    }
  }
  return result;
}

/**
 * E3.1: removes a section from a page by deleting where it's placed (`<Hero />` in the page file, or in
 * `Layout.tsx` for the navbar and footer). The section's own file stays, so Undo and the AI can bring it back.
 */
export function removeSectionUsage(
  files: ReadonlyMap<string, string>,
  sectionPath: string,
  pageFile: string | null,
): { path: string; content: string } {
  const found: { path: string; source: string; located: Located; name: string; decl: AstNode }[] =
    [];
  for (const path of [pageFile, LAYOUT_PATH]) {
    const source = path ? files.get(path) : undefined;
    if (!path || source === undefined || path === sectionPath) {
      continue;
    }
    const program = parse(path, source);
    for (const { names, decl } of importsOf(program, path, sectionPath)) {
      walk(program, (node, ancestors) => {
        if (node.type === 'JSXElement' && names.includes(jsxName(node))) {
          found.push({
            path,
            source,
            name: jsxName(node),
            decl,
            located: { program, element: node, ancestors: [...ancestors] },
          });
        }
      });
    }
  }
  if (found.length === 0) {
    throw new SiteEditError(
      "Couldn't find where this section is placed on the page. Ask the AI to remove it.",
    );
  }
  if (found.length > 1) {
    throw new SiteEditError(
      'This section is placed more than once. Ask the AI which one to remove.',
    );
  }
  const [usage] = found as [(typeof found)[number]];
  let content = removeInPlace(usage.source, usage.located);
  // Drop the import too when nothing else uses it (the import sits above the usage, so its offsets still hold).
  const stillUsed = new RegExp(`<${usage.name}\\b`).test(content);
  const specifiers = (usage.decl.specifiers as AstNode[]).length;
  if (!stillUsed && specifiers === 1 && usage.decl.end <= usage.located.element.start) {
    content = cut(content, usage.decl.start, usage.decl.end);
  }
  return { path: usage.path, content };
}
