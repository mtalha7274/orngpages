import { posix } from 'node:path';
import { LAYOUT_PATH, SITE_MANIFEST_PATH, SiteManifestSchema } from '@repo/shared';
import { type AstNode, offsetOf, parse, parseSourceRef, walk } from './jsx-locate';
import { SiteEditError } from './tools/site-edits';

/**
 * The owner's Edit text tool: finds where the words they changed are written, anywhere in the project, and rewrites
 * just those words. The page shows words that often live somewhere other than the element that shows them: a
 * heading takes its words from the page that uses it (`<PageHeader title="Matches" />`), a menu from a list each page
 * keeps (`const NAV = [{ label: 'Matches' }]`), a button from its caller (`<Button>Sign in</Button>`). So every piece
 * of text the code holds is read with the parser, and the preview's stamps (where the tapped element and the elements
 * around it were written) pick the one the owner meant. A pick that isn't clear is refused rather than guessed: a
 * guess that changed other words would save fine while the owner's words went back.
 */

export const NOT_IN_CODE =
  "This isn't written in your project's code (it may come from your app's data or the platform), so it can't be changed here. Ask the AI to change it.";
const NOT_FOUND =
  "Couldn't find this text in your project's code. It may come from your app's data (change that in Cloud → Database); otherwise ask the AI to change it.";
const AMBIGUOUS = "Couldn't pinpoint this text in your project's code; ask the AI to change it.";
const FILLED_IN =
  'Part of this line is filled in automatically (a name, a date or a number), so only the words around it can be changed here.';

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  laquo: '\u00ab',
  raquo: '\u00bb',
  middot: '\u00b7',
  bull: '\u2022',
  times: '\u00d7',
  deg: '\u00b0',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
};

/** JSX text and JSX attribute strings show `&amp;` as `&`; the page's words are compared decoded. */
function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = /^#[xX]/.test(body)
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body] ?? whole;
  });
}

function escapeJsxText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('{', '&#123;')
    .replaceAll('}', '&#125;');
}

function escapeString(text: string, quote: string): string {
  const escaped = text.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
  return quote === '`' ? escaped.replaceAll('${', '\\${') : escaped;
}

/** One piece of text the code holds that a page can show. */
interface TextSlot {
  path: string;
  /** [start, end) of the words: inside the quotes, or JSX text without the whitespace around it. */
  start: number;
  end: number;
  /** As the page shows it (entities decoded, whitespace collapsed). */
  text: string;
  writeAs: 'jsx' | 'js' | 'attribute' | 'json';
  quote: string;
  /** The prop, property or variable it's given to (`title`, `label`, `children`), else null. */
  key: string | null;
  /** The component it's a prop or child of (`PageHeader`), else null. */
  component: string | null;
  /** The top-level list or object it's kept in, with that list's words: files keeping the same list are copies,
   * kept in step. */
  declaration: string | null;
}

/** Component props that are never words on the page. */
const NOT_TEXT_PROPS = new Set([
  'accept',
  'align',
  'as',
  'autoComplete',
  'className',
  'collection',
  'color',
  'decoding',
  'field',
  'href',
  'icon',
  'id',
  'inputMode',
  'key',
  'loading',
  'method',
  'orientation',
  'path',
  'pattern',
  'rel',
  'role',
  'side',
  'size',
  'sizes',
  'sort',
  'src',
  'srcSet',
  'style',
  'target',
  'to',
  'type',
  'variant',
]);

/** Calls whose string arguments are names, keys or classes, never the page's words. */
const PLUMBING_CALLS = new Set([
  'addEventListener',
  'clsx',
  'cn',
  'cva',
  'decodeURIComponent',
  'encodeURIComponent',
  'endsWith',
  'fetch',
  'getAttribute',
  'getElementById',
  'getItem',
  'includes',
  'indexOf',
  'join',
  'localeCompare',
  'matchMedia',
  'navigate',
  'padEnd',
  'padStart',
  'querySelector',
  'querySelectorAll',
  'removeEventListener',
  'removeItem',
  'replace',
  'replaceAll',
  'require',
  'setAttribute',
  'setItem',
  'split',
  'startsWith',
  'toLocaleDateString',
  'toLocaleString',
  'toLocaleTimeString',
  'twMerge',
]);

const PASS_THROUGH = new Set([
  'ArrayExpression',
  'ChainExpression',
  'JSXExpressionContainer',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
]);

function nameOf(node: unknown): string {
  const value = node as AstNode | null | undefined;
  if (!value) {
    return '';
  }
  switch (value.type) {
    case 'Identifier':
    case 'JSXIdentifier':
      return value.name as string;
    case 'Literal':
      return String(value.value);
    case 'JSXMemberExpression':
      return `${nameOf(value.object)}.${nameOf(value.property)}`;
    case 'MemberExpression':
      return value.computed ? '' : nameOf(value.property);
    case 'JSXNamespacedName':
      return `${nameOf(value.namespace)}:${nameOf(value.name)}`;
    default:
      return '';
  }
}

/** `div`, `my-element`: written straight into the page, so its attributes are never shown as words. */
const isHostTag = (name: string) => /^[a-z]/.test(name) && !name.includes('.');

type SlotContext = { key: string | null; component: string | null } | null;

/** Where a string or JSX text is used, climbing past `cond ? 'a' : 'b'`, lists and wrappers; null when it can't be
 * page text (a comparison, an import, a class name, a host element's attribute). */
function contextOf(node: AstNode, ancestors: AstNode[]): SlotContext {
  let child = node;
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const parent = ancestors[index]!;
    if (PASS_THROUGH.has(parent.type)) {
      child = parent;
      continue;
    }
    switch (parent.type) {
      case 'ConditionalExpression':
        if (parent.test === child) {
          return null;
        }
        break;
      case 'LogicalExpression':
        if (parent.operator === '&&' && parent.left === child) {
          return null;
        }
        break;
      case 'JSXAttribute': {
        const element = nameOf(ancestors[index - 1]?.name);
        const attribute = nameOf(parent.name);
        return isHostTag(element) || NOT_TEXT_PROPS.has(attribute)
          ? null
          : { key: attribute, component: element };
      }
      case 'JSXElement': {
        const element = nameOf((parent.openingElement as AstNode).name);
        return isHostTag(element)
          ? { key: null, component: null }
          : { key: 'children', component: element };
      }
      case 'JSXFragment':
        return { key: null, component: null };
      case 'Property':
        return parent.key === child ? null : { key: nameOf(parent.key) || null, component: null };
      case 'VariableDeclarator':
        return parent.init === child ? { key: nameOf(parent.id) || null, component: null } : null;
      case 'AssignmentPattern':
      case 'AssignmentExpression': {
        const target = parent.left as AstNode;
        return parent.right === child ? { key: nameOf(target) || null, component: null } : null;
      }
      case 'ReturnStatement':
      case 'ArrowFunctionExpression':
        return { key: null, component: null };
      case 'CallExpression':
      case 'NewExpression': {
        if (parent.callee === child) {
          return null;
        }
        const callee = nameOf(parent.callee);
        return PLUMBING_CALLS.has(callee) || /^use(?!State$)[A-Z]/.test(callee)
          ? null
          : { key: null, component: null };
      }
      default:
        // Comparisons, `+`, imports, `switch` cases, types, object keys, template parts: not the page's words.
        return null;
    }
    child = parent;
  }
  return null;
}

function unwrap(node: unknown): AstNode | null {
  let current = node as AstNode | null | undefined;
  while (current && PASS_THROUGH.has(current.type) && current.type !== 'ArrayExpression') {
    current = current.expression as AstNode | undefined;
  }
  return current ?? null;
}

/** The words a top-level list or object holds, by node: copies of a list are the same words in the same order. */
const wordsOfDeclaration = new WeakMap<AstNode, string>();

function wordsIn(init: AstNode): string {
  let words = wordsOfDeclaration.get(init);
  if (words === undefined) {
    const values: string[] = [];
    walk(init, (node) => {
      const value = stringValue(node);
      if (value !== null) {
        values.push(value);
      }
      return false;
    });
    words = JSON.stringify(values);
    wordsOfDeclaration.set(init, words);
  }
  return words;
}

/** `NAV […words]` for anything inside a top-level `const NAV = [...]` (or `{...}`): data a file keeps, not a
 * component. Two files keeping a list of the same name and words (icons and links may differ) keep copies. */
function declarationOf(ancestors: AstNode[]): string | null {
  let index = 1;
  if (ancestors[index]?.type === 'ExportNamedDeclaration') {
    index += 1;
  }
  const declaration = ancestors[index];
  const declarator = ancestors[index + 1];
  if (declaration?.type !== 'VariableDeclaration' || declarator?.type !== 'VariableDeclarator') {
    return null;
  }
  const init = unwrap(declarator.init);
  const name = nameOf(declarator.id);
  return name && init && (init.type === 'ArrayExpression' || init.type === 'ObjectExpression')
    ? `${name} ${wordsIn(init)}`
    : null;
}

function stringValue(node: AstNode): string | null {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && (node.expressions as unknown[]).length === 0) {
    const [quasi] = node.quasis as { value: { cooked: string | null } }[];
    return quasi?.value.cooked ?? null;
  }
  return null;
}

function trimmedRange(source: string, start: number, end: number): [number, number] {
  const raw = source.slice(start, end);
  return [start + raw.length - raw.trimStart().length, end - (raw.length - raw.trimEnd().length)];
}

function collectSlots(path: string, source: string, program: AstNode): TextSlot[] {
  const slots: TextSlot[] = [];
  walk(program, (node, ancestors) => {
    if (node.type === 'JSXText') {
      const text = normalize(decodeEntities(source.slice(node.start, node.end)));
      const context = text ? contextOf(node, ancestors) : null;
      if (context) {
        const [start, end] = trimmedRange(source, node.start, node.end);
        slots.push({
          path,
          start,
          end,
          text,
          writeAs: 'jsx',
          quote: '',
          ...context,
          declaration: declarationOf(ancestors),
        });
      }
      return false;
    }
    const value = stringValue(node);
    if (value === null) {
      return false;
    }
    const attribute = ancestors.at(-1)?.type === 'JSXAttribute';
    // A JSX attribute string shows entities decoded and has no backslash escapes.
    const text = normalize(
      attribute ? decodeEntities(source.slice(node.start + 1, node.end - 1)) : value,
    );
    const context = text ? contextOf(node, ancestors) : null;
    if (context) {
      slots.push({
        path,
        start: node.start + 1,
        end: node.end - 1,
        text,
        writeAs: attribute ? 'attribute' : 'js',
        quote: source[node.start]!,
        ...context,
        declaration: declarationOf(ancestors),
      });
    }
    return false;
  });
  return slots;
}

/** The project's name (`useSite().name`) and menu labels (`usePages()`), which `site.json` holds. */
function manifestSlots(source: string): TextSlot[] {
  let program: AstNode;
  try {
    program = parse('site.json.ts', `(${source})`);
  } catch {
    return [];
  }
  const root = unwrap((program.body as AstNode[])[0]?.expression);
  if (root?.type !== 'ObjectExpression') {
    return [];
  }
  const slots: TextSlot[] = [];
  const add = (property: AstNode, key: string) => {
    const value = property.value as AstNode;
    if (value.type === 'Literal' && typeof value.value === 'string' && normalize(value.value)) {
      slots.push({
        path: SITE_MANIFEST_PATH,
        // The source was wrapped in one bracket to parse it.
        start: value.start,
        end: value.end - 2,
        text: normalize(value.value),
        writeAs: 'json',
        quote: '"',
        key,
        component: null,
        declaration: null,
      });
    }
  };
  for (const property of root.properties as AstNode[]) {
    const name = nameOf(property.key);
    if (name === 'name') {
      add(property, 'name');
    } else if (name === 'pages' && (property.value as AstNode).type === 'ArrayExpression') {
      for (const page of (property.value as AstNode).elements as AstNode[]) {
        for (const field of page?.type === 'ObjectExpression'
          ? (page.properties as AstNode[])
          : []) {
          if (nameOf(field.key) === 'navLabel') {
            add(field, 'label');
          }
        }
      }
    }
  }
  return slots;
}

const SOURCE_FILE = /^src\/.+\.(?:tsx|ts|jsx|js)$/;
const RESOLVE = ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts'];

interface FileInfo {
  slots: TextSlot[];
  /** Imported file → the names it's imported as here. */
  imports: Map<string, Set<string>>;
}

interface Project {
  files: Map<string, FileInfo>;
  importers: Map<string, Set<string>>;
}

function importsOf(
  program: AstNode,
  path: string,
  files: ReadonlyMap<string, string>,
): Map<string, Set<string>> {
  const imports = new Map<string, Set<string>>();
  for (const node of program.body as AstNode[]) {
    if (node.type !== 'ImportDeclaration') {
      continue;
    }
    const spec = (node.source as AstNode).value as string;
    const base = spec.startsWith('.')
      ? posix.normalize(posix.join(posix.dirname(path), spec))
      : spec.startsWith('@/')
        ? `src/${spec.slice(2)}`
        : null;
    const target = base ? RESOLVE.map((ext) => base + ext).find((file) => files.has(file)) : null;
    if (!target) {
      continue;
    }
    const names = imports.get(target) ?? new Set<string>();
    for (const specifier of node.specifiers as AstNode[]) {
      names.add(nameOf(specifier.local));
    }
    imports.set(target, names);
  }
  return imports;
}

type ProgramOf = (path: string) => AstNode | null;

/** Parses each file once per edit; null for a file that doesn't parse. */
function programCache(files: ReadonlyMap<string, string>): ProgramOf {
  const programs = new Map<string, AstNode | null>();
  return (path) => {
    if (!programs.has(path)) {
      const source = files.get(path);
      let program: AstNode | null = null;
      try {
        program = source === undefined ? null : parse(path, source);
      } catch {
        program = null;
      }
      programs.set(path, program);
    }
    return programs.get(path) ?? null;
  };
}

function analyze(files: ReadonlyMap<string, string>, programOf: ProgramOf): Project {
  const result: Project = { files: new Map(), importers: new Map() };
  for (const [path, source] of files) {
    if (!SOURCE_FILE.test(path)) {
      continue;
    }
    const program = programOf(path);
    if (!program) {
      continue;
    }
    const info = {
      slots: collectSlots(path, source, program),
      imports: importsOf(program, path, files),
    };
    result.files.set(path, info);
    for (const target of info.imports.keys()) {
      result.importers.set(target, (result.importers.get(target) ?? new Set()).add(path));
    }
  }
  const manifest = files.get(SITE_MANIFEST_PATH);
  if (manifest !== undefined) {
    result.files.set(SITE_MANIFEST_PATH, { slots: manifestSlots(manifest), imports: new Map() });
  }
  return result;
}

function reach(from: Iterable<string>, next: (path: string) => Iterable<string>, depth: number) {
  const seen = new Set(from);
  let layer = [...seen];
  for (let step = 0; step < depth && layer.length > 0; step += 1) {
    layer = layer.flatMap((path) => [...next(path)]).filter((path) => !seen.has(path));
    for (const path of layer) {
      seen.add(path);
    }
  }
  return seen;
}

/** The file of the page at `pagePath` (`/chat/abc` is the `/chat/:matchId` page). */
function pageFileFor(files: ReadonlyMap<string, string>, pagePath: string): string | null {
  let pages: { path: string; file: string }[];
  try {
    pages = SiteManifestSchema.parse(JSON.parse(files.get(SITE_MANIFEST_PATH) ?? '')).pages;
  } catch {
    return null;
  }
  const parts = (pagePath.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/').split('/');
  const page = pages.find((entry) => {
    const pattern = (entry.path.replace(/\/+$/, '') || '/').split('/');
    return (
      pattern.length === parts.length &&
      pattern.every((segment, index) => segment.startsWith(':') || segment === parts[index])
    );
  });
  return page?.file ?? null;
}

interface Located {
  path: string;
  element: AstNode;
}

/** The JSX element written at a stamp, if the file still has it. */
function locate(
  files: ReadonlyMap<string, string>,
  programOf: ProgramOf,
  stamp: string | undefined,
): Located | null {
  const ref = stamp ? parseSourceRef(stamp) : null;
  const source = ref ? files.get(ref.path) : undefined;
  const program = ref ? programOf(ref.path) : null;
  if (!ref || source === undefined || !program) {
    return null;
  }
  const offset = offsetOf(source, ref.line, ref.column);
  let found: AstNode | null = null;
  walk(program, (node) => {
    if (node.type === 'JSXElement' && node.start === offset) {
      found = node;
      return true;
    }
    return false;
  });
  return found ? { path: ref.path, element: found } : null;
}

function namesIn(expression: unknown, into: Set<string>): void {
  const node = expression as AstNode | null | undefined;
  if (!node) {
    return;
  }
  switch (node.type) {
    case 'Identifier':
      into.add(node.name as string);
      break;
    case 'MemberExpression':
      if (!node.computed) {
        into.add(nameOf(node.property));
      }
      break;
    case 'ChainExpression':
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
      namesIn(node.expression, into);
      break;
    case 'ConditionalExpression':
      namesIn(node.consequent, into);
      namesIn(node.alternate, into);
      break;
    case 'LogicalExpression':
      namesIn(node.left, into);
      namesIn(node.right, into);
      break;
    case 'CallExpression':
      if ((node.callee as AstNode).type === 'MemberExpression') {
        namesIn((node.callee as AstNode).object, into);
      }
      for (const argument of node.arguments as AstNode[]) {
        namesIn(argument, into);
      }
      break;
    case 'TemplateLiteral':
      for (const part of node.expressions as AstNode[]) {
        namesIn(part, into);
      }
      break;
  }
}

/** What the element shows its words from: `{title}` → title, `{item.label}` → label, `{...props}` → children. */
function boundKeys(element: AstNode): Set<string> {
  const keys = new Set<string>();
  for (const child of element.children as AstNode[]) {
    if (child.type === 'JSXExpressionContainer') {
      namesIn(child.expression, keys);
    }
  }
  const opening = element.openingElement as AstNode;
  if (
    (opening.attributes as AstNode[]).some((attribute) => attribute.type === 'JSXSpreadAttribute')
  ) {
    keys.add('children');
  }
  return keys;
}

/** The element's own words: its text children and its props, not what its child elements hold. */
function ownRanges(element: AstNode): [number, number][] {
  const ranges: [number, number][] = [];
  for (const child of element.children as AstNode[]) {
    if (child.type === 'JSXText' || child.type === 'JSXExpressionContainer') {
      ranges.push([child.start, child.end]);
    }
  }
  for (const attribute of (element.openingElement as AstNode).attributes as AstNode[]) {
    ranges.push([attribute.start, attribute.end]);
  }
  return ranges;
}

const within = (slot: TextSlot, [start, end]: [number, number]) =>
  slot.start >= start && slot.end <= end;

export interface TextEditInput {
  before: string;
  after: string;
  occurrence: number;
  /** The stamp of the element whose words were changed. */
  source?: string;
  /** The stamps of the elements around it, nearest first, up to its section. */
  sourceChain?: string[];
  pagePath?: string;
}

/**
 * The owner changed `before` to `after` on the page. `anchor` is the file of the tapped section or region (null for
 * the platform's own screens). Returns every file it changed.
 */
export function applyTextEdit(
  files: ReadonlyMap<string, string>,
  op: TextEditInput,
  anchor: string | null,
): Map<string, string> {
  const target = normalize(op.before);
  const after = normalize(op.after);
  const programOf = programCache(files);
  const stamped = locate(files, programOf, op.source);
  const chain = (op.sourceChain ?? [])
    .map((stamp) => locate(files, programOf, stamp))
    .filter((found): found is Located => found !== null);
  // An element no stamp marks was drawn by the platform (a kit component's own button): its words are either the
  // platform's, or a prop given to the nearest stamped element around it.
  const platformDrawn = Boolean(op.sourceChain) && !op.source;
  const anchors = [stamped?.path ?? (platformDrawn ? chain[0]?.path : undefined), anchor].filter(
    (path): path is string => Boolean(path),
  );
  if (anchors.length === 0) {
    throw new SiteEditError(NOT_IN_CODE);
  }

  const project = analyze(files, programOf);
  const connected = new Set([
    ...reach(anchors, (path) => project.importers.get(path) ?? [], 3),
    ...reach(anchors, (path) => project.files.get(path)?.imports.keys() ?? [], 3),
    SITE_MANIFEST_PATH,
  ]);
  const pageFile = op.pagePath ? pageFileFor(files, op.pagePath) : null;
  const onPage = pageFile
    ? reach([pageFile, LAYOUT_PATH], (path) => project.files.get(path)?.imports.keys() ?? [], 4)
    : new Set<string>();
  const keys = stamped ? boundKeys(stamped.element) : new Set<string>();
  const own = stamped ? ownRanges(stamped.element) : [];
  const importedFrom = (path: string, from: string) =>
    project.files.get(path)?.imports.get(from) ?? new Set<string>();

  const aroundIndex = (slot: TextSlot) =>
    chain.findIndex(
      ({ path, element }) => path === slot.path && within(slot, [element.start, element.end]),
    );

  const score = (slot: TextSlot): number => {
    let total = 0;
    if (stamped && slot.path === stamped.path && own.some((range) => within(slot, range))) {
      total += 100;
    }
    if (
      stamped &&
      slot.component &&
      slot.key &&
      keys.has(slot.key) &&
      importedFrom(slot.path, stamped.path).has(slot.component)
    ) {
      total += 40;
    }
    const around = aroundIndex(slot);
    if (around >= 0) {
      total += 30 - Math.min(around, 20);
    }
    if (slot.key && keys.has(slot.key)) {
      total += 20;
    }
    if (slot.path === stamped?.path) {
      total += 8;
    }
    if (slot.path === anchor) {
      total += 6;
    }
    if (onPage.has(slot.path)) {
      total += 4;
    }
    return total;
  };

  const scored = [...project.files.entries()]
    .filter(([path]) => connected.has(path))
    .flatMap(([, info]) => info.slots)
    .filter((slot) => slot.text === target)
    .map((slot) => ({ slot, score: score(slot) }))
    // Drawn by the platform: only a prop the stamped elements around it were given can be meant.
    .filter(({ slot }) => !platformDrawn || aroundIndex(slot) >= 0);

  if (scored.length === 0) {
    const edited = stamped
      ? editAroundFilledIn(files.get(stamped.path)!, stamped.element, target, after)
      : null;
    if (edited !== null) {
      return new Map([[stamped!.path, edited]]);
    }
    throw new SiteEditError(platformDrawn ? NOT_IN_CODE : NOT_FOUND);
  }

  const best = Math.max(...scored.map((entry) => entry.score));
  let chosen = scored.filter((entry) => entry.score === best).map((entry) => entry.slot);
  if (chosen.length > 1) {
    const [first] = chosen;
    if (chosen.every((slot) => slot.path === first!.path)) {
      // Identical words in one file: the page shows them in the order the file has them.
      const ordered = chosen.toSorted((a, b) => a.start - b.start);
      const slot = ordered[op.occurrence];
      if (!slot) {
        throw new SiteEditError(AMBIGUOUS);
      }
      chosen = [slot];
    } else if (!chosen.every((slot) => isCopyOf(slot, first!))) {
      throw new SiteEditError(AMBIGUOUS);
    }
  }
  // A list each page keeps its own copy of (a menu): change every copy, or the other pages would still show the old
  // words and the change would look undone.
  const primary = chosen[0]!;
  if (primary.declaration && primary.key) {
    for (const info of project.files.values()) {
      for (const slot of info.slots) {
        if (isCopyOf(slot, primary) && !chosen.includes(slot)) {
          chosen.push(slot);
        }
      }
    }
  }
  return writeSlots(files, chosen, after);
}

function isCopyOf(slot: TextSlot, other: TextSlot): boolean {
  return (
    slot.declaration !== null &&
    slot.key !== null &&
    slot.declaration === other.declaration &&
    slot.key === other.key &&
    slot.text === other.text
  );
}

function replacementFor(
  slot: TextSlot,
  text: string,
): { start: number; end: number; text: string } {
  switch (slot.writeAs) {
    case 'jsx':
      return { start: slot.start, end: slot.end, text: escapeJsxText(text) };
    case 'js':
      return { start: slot.start, end: slot.end, text: escapeString(text, slot.quote) };
    case 'json':
      return { start: slot.start, end: slot.end, text: JSON.stringify(text).slice(1, -1) };
    case 'attribute':
      // A JSX attribute string can't hold its own quote, and would read `&` as the start of an entity.
      return text.includes(slot.quote) || text.includes('&')
        ? { start: slot.start - 1, end: slot.end + 1, text: `{${JSON.stringify(text)}}` }
        : { start: slot.start, end: slot.end, text };
  }
  const unknown: never = slot.writeAs;
  throw new Error(`Unknown text slot kind: ${String(unknown)}`);
}

function writeSlots(
  files: ReadonlyMap<string, string>,
  slots: TextSlot[],
  text: string,
): Map<string, string> {
  const changed = new Map<string, string>();
  for (const path of new Set(slots.map((slot) => slot.path))) {
    let source = files.get(path)!;
    const edits = slots
      .filter((slot) => slot.path === path)
      .map((slot) => replacementFor(slot, text))
      .toSorted((a, b) => b.start - a.start);
    for (const edit of edits) {
      source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
    }
    changed.set(path, source);
  }
  return changed;
}

/** One file's text, by which of the identical matches it is (the Content panel's older single-file edits). */
export function replaceTextInSource(
  source: string,
  before: string,
  after: string,
  occurrence: number,
): string {
  let program: AstNode;
  try {
    program = parse('section.tsx', source);
  } catch {
    throw new SiteEditError("The section's code couldn't be read.");
  }
  const matches = collectSlots('section.tsx', source, program).filter(
    (slot) => slot.text === normalize(before),
  );
  const slot = matches[occurrence] ?? (matches.length === 1 ? matches[0] : undefined);
  if (!slot) {
    throw new SiteEditError(
      matches.length === 0
        ? "Couldn't find this text in the section's code. It may be generated automatically; ask the AI to change it."
        : AMBIGUOUS,
    );
  }
  return writeSlots(new Map([['section.tsx', source]]), [slot], normalize(after)).get(
    'section.tsx',
  )!;
}

interface Part {
  node: AstNode;
  /** Filled in as the page runs (`{year}`, `{name}`). */
  dynamic: boolean;
  /** The words, as the page shows them; empty for a space between parts. */
  words: string;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A line mixing written words with filled-in values (`© {year} {name}. All rights reserved.`) shows as one piece of
 * text on a published-style page, so it matches no single string in the code. The owner's change is placed in the
 * written words it falls in; a change to a filled-in value can't be made here. Null when no line matches.
 */
function editAroundFilledIn(
  source: string,
  element: AstNode,
  before: string,
  after: string,
): string | null {
  // Text between the element's child elements shows as one piece: split there.
  const groups: Part[][] = [[]];
  for (const child of element.children as AstNode[]) {
    if (child.type === 'JSXElement' || child.type === 'JSXFragment') {
      groups.push([]);
    } else if (child.type === 'JSXText') {
      groups.at(-1)!.push({
        node: child,
        dynamic: false,
        words: normalize(decodeEntities(source.slice(child.start, child.end))),
      });
    } else if (child.type === 'JSXExpressionContainer') {
      const expression = child.expression as AstNode;
      if (expression.type === 'JSXEmptyExpression') {
        continue;
      }
      const value = stringValue(expression);
      groups
        .at(-1)!
        .push(
          value === null
            ? { node: child, dynamic: true, words: '' }
            : { node: expression, dynamic: false, words: normalize(value) },
        );
    }
  }
  for (const parts of groups) {
    // Only written words: a plain string matched it already. Only filled-in values: nothing here to change.
    if (!parts.some((part) => part.dynamic) || !parts.some((part) => part.words)) {
      continue;
    }
    const groupOf = new Map<Part, number>();
    let count = 0;
    const pattern = parts
      .map((part) => {
        if (part.dynamic) {
          count += 1;
          groupOf.set(part, count);
          return '(.*?)';
        }
        if (!part.words) {
          return '\\s*';
        }
        count += 1;
        groupOf.set(part, count);
        return `\\s*(${part.words.split(' ').map(escapeRegex).join('\\s+')})\\s*`;
      })
      .join('');
    const match = new RegExp(`^${pattern}$`, 'd').exec(before);
    if (!match?.indices) {
      continue;
    }
    const spans = parts.map((part) => {
      const group = groupOf.get(part);
      return group === undefined ? null : match.indices![group]!;
    });
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < before.length - prefix &&
      suffix < after.length - prefix &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const oldEnd = before.length - suffix;
    const typed = after.slice(prefix, after.length - suffix);
    // The written words the change falls in: inside their own span first, then counting the spaces around them.
    const extended = (index: number): [number, number] => {
      const previous = spans.slice(0, index).findLast((span) => span !== null);
      const next = spans.slice(index + 1).find((span) => span !== null);
      return [previous?.[1] ?? 0, next?.[0] ?? before.length];
    };
    const literalAt = (wide: boolean) =>
      parts.findIndex((part, index) => {
        const span = spans[index];
        if (part.dynamic || !span) {
          return false;
        }
        const [start, end] = wide ? extended(index) : span;
        return start <= prefix && oldEnd <= end;
      });
    let index = literalAt(false);
    if (index < 0) {
      index = literalAt(true);
    }
    if (index < 0) {
      // Words typed right before or after a filled-in value (`{name}. All rights reserved.`) go in as new text there.
      const insertion = typed !== '' && prefix === oldEnd;
      const endsHere = insertion
        ? parts.findIndex((part, i) => part.dynamic && spans[i]![1] === prefix)
        : -1;
      const startsHere = insertion
        ? parts.findIndex((part, i) => part.dynamic && spans[i]![0] === prefix)
        : -1;
      if (endsHere >= 0) {
        const { end } = parts[endsHere]!.node;
        return source.slice(0, end) + escapeJsxText(typed) + source.slice(end);
      }
      if (startsHere >= 0) {
        const { start } = parts[startsHere]!.node;
        return source.slice(0, start) + escapeJsxText(typed) + source.slice(start);
      }
      throw new SiteEditError(FILLED_IN);
    }
    const [start, end] =
      spans[index]![0] <= prefix && oldEnd <= spans[index]![1] ? spans[index]! : extended(index);
    const words = normalize(before.slice(start, prefix) + typed + before.slice(oldEnd, end));
    const { node } = parts[index]!;
    if (node.type === 'JSXText') {
      const [from, to] = trimmedRange(source, node.start, node.end);
      return source.slice(0, from) + escapeJsxText(words) + source.slice(to);
    }
    const quote = source[node.start]!;
    const [from, to] = trimmedRange(source, node.start + 1, node.end - 1);
    return source.slice(0, from) + escapeString(words, quote) + source.slice(to);
  }
  return null;
}
