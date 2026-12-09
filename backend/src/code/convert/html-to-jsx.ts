import { type DefaultTreeAdapterMap, parseFragment } from 'parse5';

type Node = DefaultTreeAdapterMap['childNode'];
type Element = DefaultTreeAdapterMap['element'];

export type ElementReplacer = (element: Element) => string | null;

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

const BOOLEAN_ATTRIBUTES = new Set([
  'allowfullscreen',
  'async',
  'autofocus',
  'checked',
  'default',
  'defer',
  'disabled',
  'formnovalidate',
  'hidden',
  'inert',
  'itemscope',
  'loop',
  'multiple',
  'muted',
  'novalidate',
  'open',
  'playsinline',
  'readonly',
  'required',
  'reversed',
  'selected',
]);

const ATTRIBUTE_NAMES: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  autocomplete: 'autoComplete',
  autofocus: 'autoFocus',
  crossorigin: 'crossOrigin',
  srcset: 'srcSet',
  fetchpriority: 'fetchPriority',
  referrerpolicy: 'referrerPolicy',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  datetime: 'dateTime',
  enctype: 'encType',
  novalidate: 'noValidate',
  formnovalidate: 'formNoValidate',
  allowfullscreen: 'allowFullScreen',
  playsinline: 'playsInline',
  accesskey: 'accessKey',
  contenteditable: 'contentEditable',
  spellcheck: 'spellCheck',
  inputmode: 'inputMode',
  enterkeyhint: 'enterKeyHint',
  itemprop: 'itemProp',
  itemscope: 'itemScope',
  itemtype: 'itemType',
  'xlink:href': 'xlinkHref',
  'xml:space': 'xmlSpace',
  'accept-charset': 'acceptCharset',
  'http-equiv': 'httpEquiv',
};

function camel(name: string): string {
  return name.replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function jsxAttributeName(name: string): string {
  if (name.startsWith('data-') || name.startsWith('aria-')) {
    return name;
  }
  return ATTRIBUTE_NAMES[name] ?? (name.includes('-') ? camel(name) : name);
}

function styleObject(style: string): string {
  const entries = style
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .map((declaration) => {
      const colon = declaration.indexOf(':');
      const property = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      const key = property.startsWith('--')
        ? JSON.stringify(property)
        : camel(property.replace(/^-ms-/, 'ms-'));
      return `${key}: ${JSON.stringify(value)}`;
    });
  return `{{ ${entries.join(', ')} }}`;
}

function attributeString(element: Element): string {
  return element.attrs
    .map(({ name, value }) => {
      const jsxName = jsxAttributeName(name);
      if (name === 'style') {
        return `style=${styleObject(value)}`;
      }
      if (BOOLEAN_ATTRIBUTES.has(name) && (value === '' || value === name)) {
        return jsxName;
      }
      if (/["\\{}]/.test(value) || value.includes('\n')) {
        return `${jsxName}={${JSON.stringify(value)}}`;
      }
      return `${jsxName}="${value}"`;
    })
    .join(' ');
}

function textToJsx(text: string): string {
  if (text.length === 0) {
    return '';
  }
  // Leading/trailing spaces would be trimmed by JSX once the printer puts the text on its own line.
  if (/^\s|\s$/.test(text) || /[{}<>]/.test(text)) {
    return `{${JSON.stringify(text)}}`;
  }
  return text;
}

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

/** Serializes parsed HTML nodes as JSX. `replace` can swap an element for custom JSX (`<LeadForm />`). */
export function nodesToJsx(nodes: readonly Node[], replace?: ElementReplacer): string {
  return nodes
    .map((node) => {
      if (node.nodeName === '#text') {
        return textToJsx((node as DefaultTreeAdapterMap['textNode']).value);
      }
      if (!isElement(node)) {
        return '';
      }
      const replaced = replace?.(node);
      if (replaced !== null && replaced !== undefined) {
        return replaced;
      }
      const tag = node.tagName;
      const attrs = attributeString(node);
      const open = attrs ? `<${tag} ${attrs}` : `<${tag}`;
      const children = node.tagName === 'template' ? [] : node.childNodes;
      if (VOID_ELEMENTS.has(tag) || children.length === 0) {
        return `${open} />`;
      }
      return `${open}>${nodesToJsx(children, replace)}</${tag}>`;
    })
    .join('');
}

export function parseHtml(html: string): Node[] {
  return parseFragment(html).childNodes;
}

export function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

export function childElements(element: Element): Element[] {
  return element.childNodes.filter(isElement);
}

export function findElement(
  nodes: readonly Node[],
  predicate: (element: Element) => boolean,
): Element | null {
  for (const node of nodes) {
    if (!isElement(node)) {
      continue;
    }
    if (predicate(node)) {
      return node;
    }
    const found = findElement(node.childNodes, predicate);
    if (found) {
      return found;
    }
  }
  return null;
}

export type { Element as HtmlElement, Node as HtmlNode };
