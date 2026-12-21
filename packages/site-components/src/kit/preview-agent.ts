// Runs inside the sandboxed preview iframe (opaque origin, CODE-SITE-PLAN C6.1). The dashboard posts it the
// site's compiled bundle; it renders pages to static HTML exactly as publishing does, then runs the same
// progressive-enhancement script. Everything the dashboard asks for (highlight, select mode, "The AI is working
// here", page switching) happens here by `data-section-id`, so it never needs to trust the site's code.
import type { EditableElement, LayerSummary, SiteManifest } from '@repo/shared';
import { enhanceCloneForms, enhanceCloneStates } from '../runtime/clone';
import { enhancePage } from '../runtime/enhance';
import { APP_NAVIGATED_EVENT } from './app-router';
import { isRegion, scopeOf, sectionAt } from './preview-regions';
import { renderSitePage, type SiteBundle } from './render';

const SOURCE = 'orngpages-preview';
const VERSION = 1;
const HIGHLIGHT_MS = 1500;

interface LoadPayload {
  js: string;
  css: string;
  fontsUrl: string;
  manifest: SiteManifest;
  contentVersion: number;
  path?: string;
}

type Incoming =
  | { type: 'preview:load-site'; payload: LoadPayload }
  | { type: 'preview:navigate'; payload: { path: string } }
  /** PREVIEW-PLAN V2.1: back, forward or reload, from the builder's browser bar (attach mode). */
  | { type: 'preview:history'; payload: { action: 'back' | 'forward' | 'reload' } }
  | { type: 'preview:highlight'; payload: { sectionIds: string[]; scroll: boolean } }
  /** The builder's floating toolbar: Select (pick an element) or Text (edit words in place), or neither. */
  | { type: 'preview:set-tool'; payload: { tool: PreviewTool } }
  | { type: 'preview:editing'; payload: { sectionIds: string[] } }
  /** The selection popover's "Select parent". */
  | { type: 'preview:select-parent'; payload: Record<string, never> }
  | { type: 'preview:clear-selection'; payload: Record<string, never> }
  /** E3.5: after a save re-renders the page, select this (the removed element's parent). */
  | {
      type: 'preview:select-after-render';
      payload: { source?: string; iteration?: number; sectionId: string };
    }
  /** EDIT-MODE-FLICKER fix 1: a new version was saved; bring it into this page in place (attach mode). */
  | { type: 'preview:refresh'; payload: { contentVersion: number } }
  /** How a `preview:text-commit` save went; a failed one puts the old words back. */
  | { type: 'preview:text-result'; payload: { id: number; ok: boolean; contentVersion?: number } };

export type PreviewTool = 'select' | 'text' | null;

function post(type: string, payload: Record<string, unknown>) {
  window.parent.postMessage({ source: SOURCE, v: VERSION, type, payload }, '*');
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

const AGENT_CSS = `
[data-orngpages-highlight="true"]{outline:3px solid var(--c-primary,#6366f1);outline-offset:2px;box-shadow:0 0 0 8px color-mix(in srgb,var(--c-primary,#6366f1) 25%,transparent);transition:box-shadow 1.5s ease-out,outline-color 1.5s ease-out}
[data-orngpages-editing="true"]{position:relative;outline:2px dashed color-mix(in srgb,var(--c-primary,#6366f1) 70%,transparent);outline-offset:2px;animation:orngpages-editing 1.6s ease-in-out infinite}
[data-orngpages-editing="true"]::after{content:'Working here';position:absolute;top:8px;right:8px;z-index:50;padding:3px 10px;border-radius:999px;background:rgb(17 17 17/.85);color:#fff;font:600 12px system-ui,sans-serif;pointer-events:none}
@keyframes orngpages-editing{50%{outline-color:color-mix(in srgb,var(--c-primary,#6366f1) 25%,transparent)}}
@media (prefers-reduced-motion:reduce){[data-orngpages-editing="true"]{animation:none}}
html[data-orngpages-tool] body *{cursor:default!important}
html[data-orngpages-tool="text"] [data-orngpages-text-hover],html[data-orngpages-tool="text"] [contenteditable]{cursor:text!important}
html[data-orngpages-tool="select"] .image-missing{position:relative;display:flex;align-items:center;justify-content:center;min-height:10rem;border:1.5px dashed #3b82f6!important;background:rgb(59 130 246/.05)!important}
html[data-orngpages-tool="select"] .image-missing::after{content:'+  Add image';padding:.5rem 1rem;border-radius:999px;background:#3b82f6;color:#fff;font:600 13px system-ui,sans-serif}
[contenteditable][data-orngpages-text-editing]{outline:none!important;caret-color:#3b82f6}
#orngpages-text-frame{position:fixed;pointer-events:none;z-index:2147483647;outline:1px dashed #3b82f6;outline-offset:-1px;display:none}
#orngpages-selection-frame{position:fixed;pointer-events:none;z-index:2147483647;outline:1px solid #3b82f6;outline-offset:-1px;display:none}
#orngpages-select-overlay{position:fixed;pointer-events:none;z-index:2147483647;outline:1px solid #3b82f6;outline-offset:-1px;background:rgb(59 130 246/.04);display:none}
#orngpages-select-overlay[data-style="text"]{outline:1px dashed #3b82f6;outline-offset:-1px;background:none}
#orngpages-select-overlay span{position:absolute;top:-2px;left:-1px;transform:translateY(-100%);background:#3b82f6;color:#fff;font:500 11px/1.4 system-ui,sans-serif;padding:1px 6px;border-radius:4px;white-space:nowrap}
#orngpages-select-overlay span:empty{display:none}
`;

/** A header or footer written straight into the Layout, with no `data-section-id` of its own, is still one
 * section to point at and edit: tag it after each render. */
function tagLayoutParts(root: HTMLElement) {
  for (const tag of ['header', 'footer'] as const) {
    const part = [...root.querySelectorAll<HTMLElement>(tag)].find(
      (element) =>
        !element.closest('[data-section-id], main') && !element.querySelector('[data-section-id]'),
    );
    if (part && !root.querySelector(`[data-section-id="${tag}"]`)) {
      part.dataset.sectionId = tag;
      part.dataset.sectionType ??= tag;
    }
  }
}

/** Attributes the agent itself puts on the page: a version swap keeps them instead of copying the server's. */
const AGENT_ATTRIBUTES = new Set([
  'data-orngpages-selected',
  'data-orngpages-editing',
  'data-orngpages-highlight',
  'data-orngpages-text-hover',
]);
const AGENT_IDS = new Set([
  'orngpages-select-overlay',
  'orngpages-selection-frame',
  'orngpages-text-frame',
]);

/** Nodes a version swap leaves alone: scripts (never re-run) and the agent's own overlay and button. */
function isSwappable(node: Node): boolean {
  return !(node instanceof Element && (node.tagName === 'SCRIPT' || AGENT_IDS.has(node.id)));
}

/** CL2.3: an app page's runtime (the platform's) or code (the site's) script. */
function appScript(from: Document, kind: 'runtime' | 'code'): HTMLScriptElement | undefined {
  return [...from.querySelectorAll<HTMLScriptElement>('script[src]')].find((script) =>
    (script.getAttribute('src') ?? '').includes(`/_assets/app-${kind}.`),
  );
}

const supabaseScript = (from: Document) => from.querySelector('script[data-orngpages-supabase]');

/** Marks the agent's own `<style>`, which the server's copy of the page never has. */
const AGENT_STYLE = 'data-orngpages-agent';

/** What a page's styling depends on. A swap is only safe when this is unchanged; otherwise the page reloads. The
 * agent's own styles aren't the page's: counting them made every saved change reload the page. */
export function headSignature(doc: Document): string {
  return (
    [...doc.head.querySelectorAll(`link[rel~="stylesheet"], style:not([${AGENT_STYLE}])`)]
      // A `<noscript>` link is text on a live page but an element in a parsed copy: never part of the comparison.
      .filter((element) => !element.closest('noscript'))
      .map((element) =>
        element.tagName === 'LINK'
          ? `link:${element.getAttribute('href')}`
          : `style:${element.textContent}`,
      )
      .join('\n')
  );
}

function syncAttributes(current: Element, next: Element) {
  for (const { name, value } of next.attributes) {
    if (!AGENT_ATTRIBUTES.has(name) && current.getAttribute(name) !== value) {
      current.setAttribute(name, value);
    }
  }
  // A copy: removing attributes while walking the live list would skip some.
  for (const { name } of Array.from(current.attributes)) {
    // `data-section-*` on a Layout's header or footer is tagged by the agent too (`tagLayoutParts`).
    if (
      !next.hasAttribute(name) &&
      !AGENT_ATTRIBUTES.has(name) &&
      !name.startsWith('data-section-')
    ) {
      current.removeAttribute(name);
    }
  }
}

/**
 * EDIT-MODE-FLICKER fix 1: turns `current`'s children into `next`'s, touching only what differs. Nodes that stay the
 * same stay the same objects, so photos don't reload, fonts don't swap and the scroll position doesn't move.
 */
export function morphChildren(current: Element, next: Element) {
  const doc = current.ownerDocument;
  const isTextRun = (node: Node | null | undefined): node is Element =>
    node instanceof Element && node.hasAttribute(TEXT_RUN);
  const before = [...current.childNodes].filter((node) => isSwappable(node) && !isTextRun(node));
  const after = [...next.childNodes].filter(isSwappable);
  let previous: Node | null = null;
  for (let index = 0; index < Math.max(before.length, after.length); index += 1) {
    const old = before[index];
    const fresh = after[index];
    if (old instanceof Text && isTextRun(old.nextSibling) && fresh) {
      // A run of words the owner is typing in: emptied, with its editable copy beside it. Both stay as they are.
      previous = old.nextSibling;
    } else if (old && fresh && old.nodeType === fresh.nodeType && old.nodeName === fresh.nodeName) {
      if (old instanceof Element && old.hasAttribute('contenteditable')) {
        // The owner is typing here (the Text tool): a save landing mid-sentence must not move their cursor.
        previous = old;
      } else if (old instanceof Element && fresh instanceof Element) {
        syncAttributes(old, fresh);
        morphChildren(old, fresh);
      } else if (old.nodeValue !== fresh.nodeValue) {
        old.nodeValue = fresh.nodeValue;
      }
      previous = old;
    } else if (fresh) {
      const copy = doc.importNode(fresh, true);
      if (old) {
        old.replaceWith(copy);
      } else if (previous) {
        (previous as ChildNode).after(copy);
      } else {
        current.prepend(copy);
      }
      previous = copy;
    } else if (old) {
      old.remove();
    }
  }
}

function toRect(rect: DOMRect) {
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

/** Elements whose words aren't page text the Text tool should edit. */
const NOT_TEXT = 'textarea, option, select, script, style, noscript, svg, svg *';

/** Marks the temporary wrapper around one run of words being edited (text beside formatting, a link's icon…). */
const TEXT_RUN = 'data-orngpages-text-run';

const normalize = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/** Plain text only: no child elements other than line breaks. */
function isTextLeaf(element: Element): boolean {
  return (
    normalize(element.textContent) !== '' &&
    [...element.children].every((child) => child.tagName === 'BR')
  );
}

/** A run of words: one text node, as one JSX text or one `{value}` wrote it. */
function isRun(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE && normalize(node.nodeValue) !== '';
}

/** The one run of words in a line with nothing else (no formatting, no line break), so a tap anywhere on the line
 * means it; null otherwise. */
function singleRun(element: Element): Text | null {
  const runs = [...element.childNodes].filter(isRun);
  return element.children.length === 0 && runs.length === 1 && !element.matches(NOT_TEXT)
    ? runs[0]!
    : null;
}

/** The run of words in `element` (not its children's) drawn under the point. */
function runAt(element: Element, x: number, y: number): Text | null {
  const range = element.ownerDocument.createRange();
  for (const node of element.childNodes) {
    if (!isRun(node)) {
      continue;
    }
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) {
        return node;
      }
    }
  }
  return null;
}

/** The text the Text tool can edit at a point: one run of words, and the element it sits in. */
interface TextTarget {
  element: HTMLElement;
  run: Text;
}

/** Looks under covers too (a tint or gradient laid over a heading), top to bottom. */
function textTargetAt(doc: Document, x: number, y: number, ignore: Element): TextTarget | null {
  for (const element of doc.elementsFromPoint(x, y)) {
    if (
      !(element instanceof HTMLElement) ||
      ignore.contains(element) ||
      !sectionAt(element) ||
      element.closest(NOT_TEXT)
    ) {
      continue;
    }
    const run = singleRun(element) ?? runAt(element, x, y);
    if (run) {
      return { element, run };
    }
  }
  return null;
}

/** BU6.11: what Edit text frames, on hover and while typing: the whole element the words are in (a button, a link,
 * a heading), not just the words, which inside a button was a thin box hard to see. Words in a small inline part
 * (a `<span>` in a button) frame the button around it. */
function framedFor(element: HTMLElement): HTMLElement {
  const control = element.closest<HTMLElement>(
    'button, a[href], [role="button"], [role="tab"], [role="menuitem"], label, summary',
  );
  const section = sectionAt(element);
  return control && (!section || section.contains(control)) ? control : element;
}

function hexColor(value: string): string | undefined {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(value);
  if (!match || match[4] === '0') {
    return undefined;
  }
  return `#${[match[1], match[2], match[3]].map((part) => Number(part).toString(16).padStart(2, '0')).join('')}`;
}

function indexAmong<T extends Node>(element: T, candidates: T[]): number {
  return Math.max(0, candidates.indexOf(element));
}

/** Tags that can sit inside a line of text; an element holding only these is text with formatting (`mixed`). */
const INLINE_TAGS = new Set([
  'A',
  'ABBR',
  'B',
  'BR',
  'CODE',
  'EM',
  'I',
  'MARK',
  'S',
  'SMALL',
  'SPAN',
  'STRONG',
  'SUB',
  'SUP',
  'TIME',
  'U',
]);

function isInlineOnly(element: Element): boolean {
  return [...element.children].every((child) => INLINE_TAGS.has(child.tagName));
}

const STAMP = 'data-orngpages-src';
const LEAD_FORM = 'form[data-contact-form]';

interface Found {
  element: HTMLElement;
  info: EditableElement;
}

/** Which element a tap on `target` means: the nearest image, link, line of text or stamped box, else the section.
 * A region (CL5) is a box of its own, not a section, so it can be the line or box itself. */
function resolveTarget(target: Element, section: HTMLElement): HTMLElement {
  const own = isRegion(section);
  const slot = target.closest<HTMLElement>('.image-missing');
  if (slot && section.contains(slot)) {
    return slot;
  }
  if (target instanceof HTMLImageElement) {
    return target;
  }
  const link = target.closest<HTMLElement>('a[href]');
  if (link && section.contains(link)) {
    return link;
  }
  if (
    target instanceof HTMLElement &&
    (target !== section || own) &&
    normalize(target.textContent) !== '' &&
    isInlineOnly(target)
  ) {
    return target;
  }
  const box = target.closest<HTMLElement>(`[${STAMP}]`);
  return box && (box !== section || own) && section.contains(box) ? box : section;
}

function kindOf(element: HTMLElement, section: HTMLElement): EditableElement['kind'] {
  if (element === section && !isRegion(section)) {
    return 'section';
  }
  if (element.classList.contains('image-missing')) {
    return 'image-slot';
  }
  if (element instanceof HTMLImageElement) {
    return 'image';
  }
  if (element.matches('a[href]')) {
    return 'link';
  }
  if (normalize(element.textContent) !== '' && isInlineOnly(element)) {
    return isTextLeaf(element) ? 'text' : 'mixed';
  }
  return 'element';
}

/** Exactly `element`, described so the server can find it in the site's code. */
function describeElement(element: HTMLElement, section: HTMLElement): EditableElement {
  const all = <T extends Element>(selector: string) => [...section.querySelectorAll<T>(selector)];
  const style = section.ownerDocument.defaultView?.getComputedStyle(section);
  const scope = scopeOf(section);
  const source = element.getAttribute(STAMP) ?? undefined;
  const base = {
    sectionId: scope.id,
    sectionLabel: scope.label,
    text: '',
    textOccurrence: 0,
    sectionBackground: style ? hexColor(style.backgroundColor) : undefined,
    sectionColor: style ? hexColor(style.color) : undefined,
    source,
    // Elements one JSX tag rendered several times (a list) share a stamp: which one this is.
    iteration: source ? indexAmong(element, all(`[${STAMP}="${CSS.escape(source)}"]`)) : undefined,
    containsLeadForm: element.matches(LEAD_FORM) || element.querySelector(LEAD_FORM) !== null,
  };
  const textOf = (candidate: Element) => {
    if (!isTextLeaf(candidate)) {
      return { text: '', textOccurrence: 0 };
    }
    const text = normalize(candidate.textContent);
    const same = all('*').filter(
      (other) => isTextLeaf(other) && normalize(other.textContent) === text,
    );
    return { text, textOccurrence: indexAmong(candidate, same) };
  };

  const kind = kindOf(element, section);
  if (kind === 'section') {
    return { ...base, kind: 'section', tag: 'section' };
  }
  if (kind === 'image-slot') {
    return {
      ...base,
      kind: 'image-slot',
      tag: element.tagName.toLowerCase(),
      imageOccurrence: indexAmong(element, all('.image-missing')),
    };
  }
  if (kind === 'image') {
    const src = element.getAttribute('src') ?? '';
    return {
      ...base,
      kind: 'image',
      tag: 'img',
      src,
      alt: element.getAttribute('alt') ?? '',
      imageOccurrence: indexAmong(
        element,
        all('img').filter((image) => image.getAttribute('src') === src),
      ),
    };
  }
  const tag = element.tagName.toLowerCase();
  if (kind === 'link') {
    const href = element.getAttribute('href') ?? '';
    return {
      ...base,
      kind: 'link',
      tag,
      ...textOf(element),
      href,
      hrefOccurrence: indexAmong(
        element,
        all('a[href]').filter((other) => other.getAttribute('href') === href),
      ),
    };
  }
  const allText = normalize(element.textContent).slice(0, 2_000);
  if (kind === 'text' || kind === 'mixed') {
    return { ...base, ...textOf(element), kind, tag, text: allText };
  }
  // A box's text spans blocks: `innerText` keeps the line breaks between them ("Our work Lake Desk").
  return {
    ...base,
    kind: 'element',
    tag,
    text: normalize(element.innerText ?? allText).slice(0, 2_000),
  };
}

/** Kinds that are what a tap usually means; boxes and overlays are picked only when nothing else is there. */
const CONTENT_KINDS = new Set<EditableElement['kind']>([
  'text',
  'link',
  'image',
  'image-slot',
  'mixed',
]);

interface Layer {
  element: HTMLElement;
  kind: EditableElement['kind'];
}

/** Everything editable under a point, top to bottom (EDIT-MODE-PLAN E2.1): covered elements too, not just the
 * tapped one's ancestors, so an image under an overlay can still be reached. Cheap enough for every mousemove. */
function layersAt(doc: Document, x: number, y: number, ignore: Element): Layer[] {
  const seen = new Set<Element>();
  const layers: Layer[] = [];
  for (const target of doc.elementsFromPoint(x, y)) {
    const section = sectionAt(target);
    if (ignore.contains(target) || !section) {
      continue;
    }
    const element = resolveTarget(target, section);
    if (!seen.has(element)) {
      seen.add(element);
      layers.push({ element, kind: kindOf(element, section) });
    }
  }
  // The section goes last, whatever the stacking order said.
  return layers.toSorted((a, b) => Number(a.kind === 'section') - Number(b.kind === 'section'));
}

function defaultLayer(layers: Layer[]): Layer | undefined {
  return layers.find((layer) => CONTENT_KINDS.has(layer.kind)) ?? layers[0];
}

/** An empty box stretched over its parent (an image tint, a gradient). */
function isOverlay(element: HTMLElement): boolean {
  const parent = element.parentElement;
  const view = element.ownerDocument.defaultView;
  if (!parent || !view || normalize(element.textContent) !== '' || element.querySelector('img')) {
    return false;
  }
  const position = view.getComputedStyle(element).position;
  if (position !== 'absolute' && position !== 'fixed') {
    return false;
  }
  const own = element.getBoundingClientRect();
  const outer = parent.getBoundingClientRect();
  return own.width * own.height >= 0.8 * outer.width * outer.height;
}

const TAG_LABELS: Record<string, string> = {
  h1: 'Heading',
  h2: 'Heading',
  h3: 'Heading',
  h4: 'Heading',
  h5: 'Heading',
  h6: 'Heading',
  p: 'Paragraph',
  li: 'List item',
  blockquote: 'Quote',
  figcaption: 'Caption',
  label: 'Label',
  button: 'Button',
  ul: 'List',
  ol: 'List',
  nav: 'Menu',
  figure: 'Figure',
  header: 'Header',
  footer: 'Footer',
  svg: 'Icon',
  form: 'Form',
  article: 'Card',
};

const snippet = (text: string) => (text.length > 32 ? `${text.slice(0, 31)}…` : text);

function layerLabel({ element, info }: Found): string {
  switch (info.kind) {
    case 'section':
      return `${info.sectionLabel} section`;
    case 'image':
      return info.alt ? `Image: ${snippet(info.alt)}` : 'Image';
    case 'image-slot':
      return 'Empty image spot';
    case 'link': {
      const button = /\bbtn\b|button/i.test(element.className);
      return `${button ? 'Button' : 'Link'}${info.text ? `: “${snippet(info.text)}”` : ''}`;
    }
    case 'text':
    case 'mixed':
      return `${TAG_LABELS[info.tag] ?? 'Text'}: “${snippet(info.text)}”`;
    default: {
      if (element.matches(LEAD_FORM)) {
        return 'Contact form';
      }
      if (isOverlay(element)) {
        return 'Overlay';
      }
      const name = TAG_LABELS[info.tag] ?? 'Box';
      return info.text ? `${name}: “${snippet(info.text)}”` : name;
    }
  }
}

/** PREVIEW-PLAN V1.3: `attach` runs on a page the server already rendered (the real-URL preview):
 * it adds the select and edit tools to that DOM, lets same-site links navigate for real, and never renders the
 * site itself. Without it, the agent renders the site from a posted bundle (the old `srcdoc` preview). */
export interface PreviewAgentOptions {
  attach?: boolean;
}

/** Where the attach agent keeps the scroll position across the reload that follows each saved change. */
const SCROLL_KEY = 'orngpages-preview-scroll:';
/** The dashboard adds this to the URL when it reloads the frame for a new version (keep the scroll then). */
export const PREVIEW_VERSION_PARAM = '_v';
/** EDIT-MODE-FLICKER fix 4: the scroll position to land on, set by whoever reloads the page. It survives a change of
 * preview origin (the address's token turns over every hour), which `sessionStorage` doesn't. */
export const PREVIEW_SCROLL_PARAM = '_y';

export function startPreviewAgent(doc: Document = document, options: PreviewAgentOptions = {}) {
  const attach = options.attach === true;
  const root = attach
    ? doc.body
    : (doc.getElementById('root') ?? doc.body.appendChild(doc.createElement('div')));
  const siteStyle = doc.createElement('style');
  const fonts = doc.createElement('link');
  if (!attach) {
    doc.head.appendChild(siteStyle);
    fonts.rel = 'stylesheet';
  }
  const agentStyle = doc.head.appendChild(doc.createElement('style'));
  agentStyle.setAttribute(AGENT_STYLE, '');
  agentStyle.textContent = AGENT_CSS;
  if (!attach) {
    doc.head.appendChild(fonts);
  }
  const overlay = doc.body.appendChild(doc.createElement('div'));
  overlay.id = 'orngpages-select-overlay';
  const overlayLabel = overlay.appendChild(doc.createElement('span'));
  /** The Text tool's frame around the words being typed in: the hover's dashed box, drawn over the page (never on
   * the words themselves, so nothing in the layout moves). */
  const textFrame = doc.body.appendChild(doc.createElement('div'));
  textFrame.id = 'orngpages-text-frame';
  /** The selected element's frame: the hover's box, drawn over the page (an outline on the element itself sat outside
   * it and followed its corners, so it never matched what hovering showed). */
  const selectionFrame = doc.body.appendChild(doc.createElement('div'));
  selectionFrame.id = 'orngpages-selection-frame';
  /** Moves the frame when the selected element or the page changes size (a photo loading above it), not only on
   * scroll. */
  const selectionResize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => reportRect());

  let site: { bundle: SiteBundle; payload: LoadPayload } | null = null;
  let path = '/';
  let tool: PreviewTool = null;
  let editing: string[] = [];
  let hovered: HTMLElement | Text | null = null;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;

  const byId = (id: string) =>
    doc.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(id)}"]`);

  function applyEditing() {
    for (const element of doc.querySelectorAll('[data-orngpages-editing]')) {
      element.removeAttribute('data-orngpages-editing');
    }
    for (const id of editing) {
      byId(id)?.setAttribute('data-orngpages-editing', 'true');
    }
  }

  function render() {
    if (!site) {
      return;
    }
    const { bundle, payload } = site;
    if (!bundle.pages[path]) {
      path = '/';
    }
    try {
      const html = renderSitePage(bundle, {
        path,
        manifest: payload.manifest,
        mode: 'preview',
        year: new Date().getFullYear(),
      });
      const scroll = doc.scrollingElement?.scrollTop ?? 0;
      root.innerHTML = html;
      tagLayoutParts(root);
      placeTextFrame();
      doc.scrollingElement?.scrollTo({ top: scroll, behavior: 'instant' });
      enhancePage(doc);
      // CLONE-ORIGINAL-PLAN CO5: a clone's clicks work in the preview; its forms don't send from it.
      enhanceCloneStates(doc);
      enhanceCloneForms(doc, { preview: true });
      applyEditing();
      handles = new Map();
      handleOf = new WeakMap();
      selected = null;
      lastLayers = [];
      reselectAfterRender();
      reportRect();
      const page = payload.manifest.pages.find((entry) => entry.path === path);
      doc.title = page?.title ?? payload.manifest.name;
      post('preview:page-changed', { path });
      void (doc.fonts?.ready ?? Promise.resolve()).then(() =>
        post('preview:rendered', { contentVersion: payload.contentVersion }),
      );
    } catch (error) {
      post('preview:error', { message: error instanceof Error ? error.message : String(error) });
    }
  }

  function load(payload: LoadPayload) {
    if (site && site.payload.contentVersion > payload.contentVersion) {
      return;
    }
    /* oxlint-disable no-underscore-dangle, typescript/no-implied-eval -- evaluating the site bundle is this
       frame's whole job; it's an opaque-origin sandbox with nothing to protect */
    const scope: { __ORNGPAGES_SITE__?: SiteBundle } = {};
    try {
      // The bundle is an IIFE assigning `__ORNGPAGES_SITE__`; evaluate it with that name bound to our scope. It runs in
      // this opaque-origin frame only, which can't reach the dashboard, its cookies or its storage.
      new Function(
        'scope',
        `var __ORNGPAGES_SITE__;${payload.js};scope.__ORNGPAGES_SITE__=__ORNGPAGES_SITE__;`,
      )(scope);
    } catch (error) {
      post('preview:error', { message: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (!scope.__ORNGPAGES_SITE__) {
      post('preview:error', { message: 'The site bundle did not load' });
      return;
    }
    siteStyle.textContent = payload.css;
    if (fonts.href !== payload.fontsUrl && payload.fontsUrl) {
      fonts.href = payload.fontsUrl;
    }
    site = { bundle: scope.__ORNGPAGES_SITE__, payload };
    /* oxlint-enable no-underscore-dangle, typescript/no-implied-eval */
    if (payload.path) {
      path = payload.path;
    }
    render();
  }

  function navigate(next: string) {
    if (attach) {
      if (next.startsWith('/') && next !== doc.location.pathname) {
        doc.location.assign(next);
      }
      return;
    }
    if (!site?.bundle.pages[next]) {
      return;
    }
    if (next !== path) {
      path = next;
      render();
      doc.scrollingElement?.scrollTo({ top: 0 });
    }
  }

  function highlight(ids: string[], scroll: boolean) {
    clearTimeout(highlightTimer);
    for (const element of doc.querySelectorAll('[data-orngpages-highlight]')) {
      element.removeAttribute('data-orngpages-highlight');
    }
    const elements = ids.map(byId).filter((element) => element !== null);
    for (const element of elements) {
      element.setAttribute('data-orngpages-highlight', 'true');
    }
    if (scroll && elements[0]) {
      elements[0].scrollIntoView({
        behavior: reducedMotion() ? 'auto' : 'smooth',
        block: 'center',
      });
    }
    highlightTimer = setTimeout(() => {
      for (const element of elements) {
        element.removeAttribute('data-orngpages-highlight');
      }
    }, HIGHLIGHT_MS);
  }

  function showOverlay(element: HTMLElement | Text | null, label = '') {
    hovered = element;
    if (!element || !tool) {
      overlay.style.display = 'none';
      return;
    }
    let rect: DOMRect;
    if (element instanceof Text) {
      const range = doc.createRange();
      range.selectNodeContents(element);
      rect = range.getBoundingClientRect();
    } else {
      rect = element.getBoundingClientRect();
    }
    Object.assign(overlay.style, {
      display: 'block',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    overlay.dataset.style = tool;
    overlayLabel.textContent = label;
  }

  function placeSelectionFrame(rect: ReturnType<typeof toRect> | null) {
    if (!rect) {
      selectionFrame.style.display = 'none';
      return;
    }
    Object.assign(selectionFrame.style, {
      display: 'block',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  }

  /** Where the selected element is on screen, for the builder's popover beside it (and its frame). At most once a
   * frame. */
  let rectFrame = 0;
  function reportRect() {
    if (rectFrame) {
      return;
    }
    rectFrame = requestAnimationFrame(() => {
      rectFrame = 0;
      const rect =
        tool === 'select' && selected?.isConnected
          ? toRect(selected.getBoundingClientRect())
          : null;
      placeSelectionFrame(rect);
      post('preview:selection-rect', { rect });
    });
  }

  // E2.2: short handles for the elements described to the dashboard; reset on every render (the DOM is replaced).
  let handles = new Map<string, HTMLElement>();
  let handleOf = new WeakMap<Element, string>();
  let nextHandle = 0;
  /** What was stacked under the last click, kept while Alt/Option-click steps down through it. */
  let lastLayers: HTMLElement[] = [];
  let selected: HTMLElement | null = null;
  /** Re-select this after the next render (the page re-renders after every saved change, E3.5). */
  let pendingSelect: { source?: string; iteration?: number; sectionId: string } | null = null;
  /** Attach mode: the content version this page shows (its `orngpages-content-version` meta, then each swap). */
  let shownVersion = 0;
  /** The Text tool: the span being typed in (`element`), the element framed while it's edited (`framed`), the wrapper
   * beside the run of words, the run itself (emptied meanwhile), what the run held before, and the stamps of the
   * elements around it. */
  let textEdit: {
    element: HTMLElement;
    framed: HTMLElement;
    wrapper: HTMLElement;
    run: Text;
    info: EditableElement;
    original: string;
    sourceChain: string[];
  } | null = null;
  let nextCommitId = 0;
  /** Typed text sent to be saved: shown even if an older version is swapped in first, put back if the save fails. */
  const pendingTexts = new Map<number, { node: Text; before: string; after: string }>();
  /** Versions the Text tool saved: they change only words this page already shows. */
  const quietVersions = new Set<number>();
  /** App pages: the newest version that arrived while a text edit or a text save was under way, swapped in after. */
  let heldVersion = 0;
  /** App pages: the running app's code is older than the words on screen (text saves not swapped in yet). */
  let appBehind = false;
  let swapping = false;
  let textHover: HTMLElement | null = null;

  /** The page's URL for a version, keeping the scroll position for the reload fallback (fix 4). */
  function versionUrl(version: number): URL {
    const url = new URL(doc.location.href);
    url.searchParams.set(PREVIEW_VERSION_PARAM, String(version));
    url.searchParams.set(
      PREVIEW_SCROLL_PARAM,
      String(Math.round(doc.scrollingElement?.scrollTop ?? 0)),
    );
    return url;
  }

  /**
   * Fix 1: brings a newly saved version into this page without reloading it: fetch the page's new HTML and swap only
   * what changed. A change to the page's styles (a theme change) or a failed fetch reloads the page instead.
   */
  async function refresh(version: number, catchingUp = false) {
    if (version < shownVersion || (version === shownVersion && !catchingUp)) {
      return;
    }
    const url = versionUrl(version);
    try {
      const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const next = new DOMParser().parseFromString(await response.text(), 'text/html');
      const nextVersion = Number(
        next.querySelector<HTMLMetaElement>('meta[name="orngpages-content-version"]')?.content ??
          version,
      );
      if (nextVersion < shownVersion) {
        return;
      }
      if (doc.getElementById('orngpages-app')) {
        // CLEAN-APPS-PLAN CL2.3: an app page is React's. A morph swapped the running app for the server's empty
        // shell ("Sign in to continue." until a reload), so its styles and code are swapped in and it re-renders.
        if (textEdit) {
          // The owner started typing while the page was fetched: the swap would throw their words away. Later.
          heldVersion = Math.max(heldVersion, version);
          appBehind ||= catchingUp;
          return;
        }
        // The selection is found again by where it was written: the re-render replaces every element.
        pendingSelect ??=
          tool === 'select' && selected ? (describeIn(selected)?.info ?? null) : null;
        swapping = true;
        const swapped = await swapApp(next).finally(() => {
          swapping = false;
        });
        if (!swapped) {
          doc.location.replace(url);
          return;
        }
        appBehind = false;
        doc.title = next.title;
        shownVersion = Math.max(nextVersion, version);
        // React renders on its own schedule: tag the new markup once it's on screen.
        requestAnimationFrame(() => requestAnimationFrame(afterSwap));
        return;
      }
      if (headSignature(next) !== headSignature(doc)) {
        doc.location.replace(url);
        return;
      }
      doc.title = next.title;
      morphChildren(root, next.body);
      shownVersion = Math.max(nextVersion, version);
      afterSwap();
    } catch {
      doc.location.replace(url);
    }
  }

  const isAppPage = () => doc.getElementById('orngpages-app') !== null;

  /**
   * BUILDER-UI-PLAN BU6.8: a new version, as the builder announces it. On an app page, swapping one in re-renders the
   * whole app (every element is replaced), which would throw away the words being typed and jolt the page after
   * every text save. So while a text edit or a text save is under way the version waits; a version that only holds
   * the owner's saved words (already on screen) isn't swapped in at all until they leave Edit text.
   */
  function requestRefresh(version: number) {
    if (version <= shownVersion) {
      return;
    }
    if (!isAppPage()) {
      // A published-style page is morphed in place, keeping the line being typed in.
      void refresh(version);
      return;
    }
    if (textEdit || pendingTexts.size > 0 || swapping) {
      heldVersion = Math.max(heldVersion, version);
      return;
    }
    let quiet = true;
    for (let next = shownVersion + 1; next <= version; next += 1) {
      quiet &&= quietVersions.has(next);
    }
    if (quiet) {
      shownVersion = version;
      appBehind = true;
      post('preview:rendered', { contentVersion: version });
      catchUp();
      return;
    }
    void refresh(version).then(catchUp);
  }

  /** Swaps in what waited, once nothing is being typed or saved: a held version, or (out of Edit text) the code of the
   * words already saved, so the app's own re-renders and other pages show them too. */
  function catchUp() {
    if (textEdit || pendingTexts.size > 0 || swapping) {
      return;
    }
    if (heldVersion > shownVersion) {
      const version = heldVersion;
      heldVersion = 0;
      requestRefresh(version);
      return;
    }
    if (appBehind && tool !== 'text') {
      void refresh(shownVersion, true).then(catchUp);
    }
  }

  /**
   * CL2.3: brings a new version into a running app page: the page's styles, then its code (when it changed), then
   * the app renders again with the signed-in visitor and the scroll where they were, and reads its data afresh.
   * False when that can't be done in place (the platform's runtime changed, or the page is no longer an app page),
   * and the page reloads instead.
   */
  async function swapApp(next: Document): Promise<boolean> {
    /* oxlint-disable no-underscore-dangle -- the app runtime's global (app-browser.tsx) */
    const app = (window as unknown as { __ORNGPAGES_APP__?: { remount: () => boolean } })
      .__ORNGPAGES_APP__;
    /* oxlint-enable no-underscore-dangle */
    const config = doc.getElementById('orngpages-app-config');
    const nextConfig = next.getElementById('orngpages-app-config');
    if (!app || !config || !nextConfig) {
      return false;
    }
    const code = appScript(doc, 'code');
    const nextCode = appScript(next, 'code')?.getAttribute('src');
    if (
      !nextCode ||
      appScript(doc, 'runtime')?.getAttribute('src') !==
        appScript(next, 'runtime')?.getAttribute('src') ||
      // EXTERNAL-BACKEND-PLAN EB3: the page's security policy names its Supabase, and only a load brings a new one.
      supabaseScript(doc)?.outerHTML !== supabaseScript(next)?.outerHTML ||
      !syncHeadStyles(next)
    ) {
      return false;
    }
    config.textContent = nextConfig.textContent;
    if (code?.getAttribute('src') !== nextCode) {
      const loaded = await new Promise<boolean>((resolve) => {
        const script = doc.createElement('script');
        script.src = nextCode;
        script.addEventListener('load', () => resolve(true), { once: true });
        script.addEventListener('error', () => resolve(false), { once: true });
        doc.body.appendChild(script);
      });
      if (!loaded) {
        return false;
      }
      code?.remove();
    }
    if (!app.remount()) {
      return false;
    }
    window.dispatchEvent(new Event('orngpages:data'));
    return true;
  }

  /** CL2.3: the page's own styles and font links take the new version's, in place. False when they don't line up
   * one for one (a font added or removed), and the page reloads instead. */
  function syncHeadStyles(next: Document): boolean {
    const selector = `link[rel~="stylesheet"], style:not([${AGENT_STYLE}])`;
    const styles = (from: Document) =>
      [...from.head.querySelectorAll<HTMLElement>(selector)].filter(
        (element) => !element.closest('noscript'),
      );
    const current = styles(doc);
    const fresh = styles(next);
    if (
      current.length !== fresh.length ||
      current.some((element, index) => element.tagName !== fresh[index]!.tagName)
    ) {
      return false;
    }
    current.forEach((element, index) => {
      const replacement = fresh[index]!;
      if (element instanceof HTMLLinkElement) {
        const href = replacement.getAttribute('href') ?? '';
        if (element.getAttribute('href') !== href) {
          element.setAttribute('href', href);
        }
      } else if (element.textContent !== replacement.textContent) {
        element.textContent = replacement.textContent;
      }
    });
    return true;
  }

  /** What `render` does after new markup lands, for a swapped page. */
  function afterSwap() {
    tagLayoutParts(root);
    applyEditing();
    placeTextFrame();
    for (const pending of pendingTexts.values()) {
      if (
        pending.node.isConnected &&
        normalize(pending.node.textContent) !== normalize(pending.after)
      ) {
        // Typed before this version was saved: keep showing it until its own save lands.
        pending.node.textContent = pending.after;
      }
    }
    handles = new Map();
    handleOf = new WeakMap();
    const wasSelected = selected;
    selected = null;
    lastLayers = [];
    if (pendingSelect) {
      reselectAfterRender();
    } else if (wasSelected?.isConnected && tool === 'select') {
      // The same element is still here (the swap kept it): keep it selected.
      const found = describeIn(wasSelected);
      if (found) {
        select(found);
      }
    } else {
      clearSelection(wasSelected !== null);
    }
    post('preview:rendered', { contentVersion: shownVersion });
  }

  function handleFor(element: HTMLElement): string {
    let handle = handleOf.get(element);
    if (!handle) {
      nextHandle += 1;
      handle = `h${nextHandle}`;
      handleOf.set(element, handle);
      handles.set(handle, element);
    }
    return handle;
  }

  function summarize(found: Found): LayerSummary {
    return {
      handle: handleFor(found.element),
      kind: found.info.kind,
      label: layerLabel(found),
      tag: found.info.tag,
      source: found.info.source,
      iteration: found.info.iteration,
    };
  }

  function describeIn(element: HTMLElement): Found | null {
    const section = sectionAt(element);
    return section ? { element, info: describeElement(element, section) } : null;
  }

  /** From the element's parent up to its section: the stamped boxes, links and the section itself. */
  function parentsOf(element: HTMLElement): Found[] {
    const section = sectionAt(element);
    const result: Found[] = [];
    if (!section || element === section) {
      return result;
    }
    for (let current = element.parentElement; current; current = current.parentElement) {
      if (current === section || current.hasAttribute(STAMP) || current.matches('a[href]')) {
        result.push({ element: current, info: describeElement(current, section) });
      }
      if (current === section) {
        break;
      }
    }
    return result;
  }

  function select(found: Found, layers?: HTMLElement[], additive = false) {
    if (layers) {
      lastLayers = layers;
    } else if (!lastLayers.includes(found.element)) {
      lastLayers = [];
    }
    selected = found.element;
    for (const element of doc.querySelectorAll('[data-orngpages-selected]')) {
      element.removeAttribute('data-orngpages-selected');
    }
    found.element.setAttribute('data-orngpages-selected', 'true');
    placeSelectionFrame(toRect(found.element.getBoundingClientRect()));
    selectionResize?.disconnect();
    selectionResize?.observe(found.element);
    selectionResize?.observe(doc.body);
    // The frame says enough now; drop the hover box.
    showOverlay(null);
    post('preview:element-selected', {
      ...found.info,
      label: layerLabel(found),
      handle: handleFor(found.element),
      layers: [],
      parents: parentsOf(found.element).map(summarize),
      children: [],
      rect: toRect(found.element.getBoundingClientRect()),
      additive,
    });
  }

  function clearSelection(notify: boolean) {
    for (const element of doc.querySelectorAll('[data-orngpages-selected]')) {
      element.removeAttribute('data-orngpages-selected');
    }
    selected = null;
    lastLayers = [];
    placeSelectionFrame(null);
    selectionResize?.disconnect();
    if (notify) {
      post('preview:selection-cleared', {});
    }
  }

  function selectAt(event: MouseEvent) {
    const layers = layersAt(doc, event.clientX, event.clientY, overlay);
    if (layers.length === 0) {
      return;
    }
    const elements = layers.map((layer) => layer.element);
    // Alt/Option-click steps down through what's stacked under the pointer (E2.4).
    const current = selected ? elements.indexOf(selected) : -1;
    const next =
      event.altKey && current >= 0 ? layers[(current + 1) % layers.length] : defaultLayer(layers);
    const found = next ? describeIn(next.element) : null;
    if (found) {
      select(found, elements, event.shiftKey);
    }
  }

  function selectParent() {
    const parent = selected ? parentsOf(selected)[0] : undefined;
    if (parent) {
      select(parent);
    }
    return parent !== undefined;
  }

  function reselectAfterRender() {
    const wanted = pendingSelect;
    pendingSelect = null;
    if (!wanted || tool !== 'select') {
      return;
    }
    const section = byId(wanted.sectionId);
    const matches = wanted.source
      ? [...doc.querySelectorAll<HTMLElement>(`[${STAMP}="${CSS.escape(wanted.source)}"]`)]
      : [];
    const element = matches[wanted.iteration ?? 0] ?? matches[0] ?? section;
    const found = element ? describeIn(element) : null;
    if (found) {
      select(found);
    }
  }

  function setTextHover(element: HTMLElement | null) {
    if (textHover !== element) {
      textHover?.removeAttribute('data-orngpages-text-hover');
      element?.setAttribute('data-orngpages-text-hover', '');
      textHover = element;
    }
  }

  /** A run of words described as text of its own: its words, and which of the section's identical runs it is. */
  function describeRun(run: Text, parent: HTMLElement): Found | null {
    const found = describeIn(parent);
    const section = sectionAt(parent);
    if (!found || !section) {
      return null;
    }
    const text = normalize(run.nodeValue);
    const walker = doc.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    const same: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Text && normalize(node.nodeValue) === text) {
        same.push(node);
      }
    }
    return {
      element: parent,
      info: { ...found.info, kind: 'text', text, textOccurrence: indexAmong(run, same) },
    };
  }

  /** Where the elements around `element` were written, nearest first, up to its section: which use of a shared
   * component (a card title, a button) holds the words, since those elements are stamped with the component's file. */
  function stampsAround(element: HTMLElement): string[] {
    const section = sectionAt(element);
    const stamps: string[] = [];
    for (
      let current = element.parentElement;
      current && stamps.length < 12;
      current = current.parentElement
    ) {
      const stamp = current.getAttribute(STAMP);
      if (stamp && stamp !== stamps.at(-1)) {
        stamps.push(stamp);
      }
      if (current === section) {
        break;
      }
    }
    return stamps;
  }

  /** The page the preview shows, for the server to look for words a page passes in. */
  function currentPath(): string {
    return attach ? doc.location.pathname : path;
  }

  /** Draws the frame around the words being typed in (again as they grow, wrap or scroll), or hides it. */
  function placeTextFrame() {
    if (!textEdit?.element.isConnected || !textEdit.framed.isConnected) {
      textFrame.style.display = 'none';
      return;
    }
    const rect = textEdit.framed.getBoundingClientRect();
    Object.assign(textFrame.style, {
      display: 'block',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  }

  /**
   * Makes the words editable right where they were pressed: set during `mousedown`, the browser's own caret
   * placement and drag-to-select then work as in any text field. Only the words themselves are editable, never their
   * element or the spaces around them: the static page merges `{' '}Our work{' '}` into one text node, and an
   * editable region shows a line's leading space (the heading shifted right). So a wrapper beside the run holds those
   * spaces as plain text around an editable span with just the words, and the run is emptied until the edit ends.
   * CL5: the run itself never moves. On an app screen React holds it, and a re-render mid-edit (new data, a message
   * arriving) that inserted or removed next to a moved node would crash the app.
   */
  function startTextEdit({ element: parent, run }: TextTarget) {
    if (textEdit?.element.contains(run)) {
      return;
    }
    finishTextEdit(true);
    const found = describeRun(run, parent);
    if (!found) {
      return;
    }
    const original = run.nodeValue ?? '';
    const wrapper = doc.createElement('span');
    wrapper.setAttribute(TEXT_RUN, '');
    const element = doc.createElement('span');
    element.textContent = original.trim();
    wrapper.append(/^\s*/.exec(original)![0], element, /\s*$/.exec(original)![0]);
    run.after(wrapper);
    run.nodeValue = '';
    textEdit = {
      element,
      framed: framedFor(parent),
      wrapper,
      run,
      info: found.info,
      original,
      sourceChain: stampsAround(parent),
    };
    try {
      element.contentEditable = 'plaintext-only';
    } catch {
      // Older browsers: rich editing, kept to plain text by the paste handler and `textContent` on commit.
      element.contentEditable = 'true';
    }
    element.setAttribute('data-orngpages-text-editing', '');
    setTextHover(null);
    showOverlay(null);
    placeTextFrame();
  }

  /** Ends the edit; `keep` sends changed words to be saved, otherwise they're put back. */
  function finishTextEdit(keep: boolean) {
    const current = textEdit;
    if (!current) {
      return;
    }
    textEdit = null;
    placeTextFrame();
    const { element, wrapper, run, info, original, sourceChain } = current;
    const typed = normalize(element.textContent);
    const changed = keep && typed !== '' && typed !== normalize(original);
    // The run keeps the spaces around it (`Made for ` before `<em>`), so the words don't run into their neighbours.
    const after = `${/^\s*/.exec(original)![0]}${typed}${/\s*$/.exec(original)![0]}`;
    run.nodeValue = changed ? after : original;
    wrapper.remove();
    if (!changed) {
      catchUp();
      return;
    }
    nextCommitId += 1;
    pendingTexts.set(nextCommitId, { node: run, before: original, after });
    post('preview:text-commit', {
      id: nextCommitId,
      element: info,
      after: typed,
      sourceChain,
      pagePath: currentPath(),
    });
  }

  function textResult(id: number, ok: boolean, contentVersion?: number) {
    const pending = pendingTexts.get(id);
    pendingTexts.delete(id);
    if (ok && contentVersion !== undefined) {
      quietVersions.add(contentVersion);
    }
    if (
      !ok &&
      pending?.node.isConnected &&
      normalize(pending.node.textContent) === normalize(pending.after)
    ) {
      pending.node.textContent = pending.before;
    }
    catchUp();
  }

  /** Focus and a caret at the pointer, for when the browser didn't place one itself. */
  function focusAt(element: HTMLElement, x: number, y: number) {
    element.focus({ preventScroll: true });
    const caret = doc.caretPositionFromPoint?.(x, y);
    const selection = doc.getSelection();
    if (caret && selection && element.contains(caret.offsetNode)) {
      selection.collapse(caret.offsetNode, caret.offset);
    }
  }

  function setTool(next: PreviewTool) {
    if (next !== 'text') {
      finishTextEdit(true);
    }
    if (next !== 'select') {
      clearSelection(false);
    }
    tool = next;
    if (
      next === 'select' &&
      doc.activeElement instanceof HTMLElement &&
      doc.activeElement !== doc.body
    ) {
      // A field the visitor was typing in stays a field to select, not one to type in.
      doc.activeElement.blur();
    }
    if (next) {
      doc.documentElement.dataset.orngpagesTool = next;
    } else {
      delete doc.documentElement.dataset.orngpagesTool;
    }
    setTextHover(null);
    showOverlay(null);
    reportRect();
    catchUp();
  }

  doc.addEventListener('mousemove', (event) => {
    if (tool === 'select') {
      // Hovering keeps picking out other elements while something is selected, as other builders do.
      const layers = layersAt(doc, event.clientX, event.clientY, overlay);
      const top = defaultLayer(layers);
      // Already selected (its frame says enough): don't also cover it with the hover box.
      if (!top || top.element === selected) {
        showOverlay(null);
        return;
      }
      const found = describeIn(top.element);
      showOverlay(top.element, found ? (layerLabel(found).split(':')[0] ?? '') : '');
    } else if (tool === 'text') {
      const target = textTargetAt(doc, event.clientX, event.clientY, overlay);
      const hover = target && !textEdit?.element.contains(target.run) ? target : null;
      setTextHover(hover?.element ?? null);
      showOverlay(hover ? framedFor(hover.element) : null);
    }
  });
  doc.addEventListener(
    'scroll',
    () => {
      showOverlay(hovered, overlayLabel.textContent ?? '');
      placeTextFrame();
      reportRect();
    },
    true,
  );
  window.addEventListener('resize', () => {
    placeTextFrame();
    reportRect();
  });
  // Typing can widen the words or wrap them onto another line: the frame follows.
  doc.addEventListener('input', placeTextFrame, true);
  doc.addEventListener(
    'mousedown',
    (event) => {
      if (tool !== 'text' || (textEdit && textEdit.element.contains(event.target as Node))) {
        return;
      }
      const target = textTargetAt(doc, event.clientX, event.clientY, overlay);
      if (target) {
        startTextEdit(target);
      } else {
        finishTextEdit(true);
      }
    },
    true,
  );
  // BU6.10: Select picks a text field, a dropdown or a button like anything else. Pressing on it mustn't focus it,
  // open the dropdown, or reach the app's own press handlers (a menu or popover opening): the press goes no further,
  // and the click selects (below).
  for (const type of ['pointerdown', 'mousedown'] as const) {
    doc.addEventListener(
      type,
      (event) => {
        if (tool === 'select') {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true,
    );
  }
  doc.addEventListener(
    'focusout',
    (event) => {
      if (textEdit && event.target === textEdit.element) {
        finishTextEdit(true);
      }
    },
    true,
  );
  doc.addEventListener(
    'paste',
    (event) => {
      if (!textEdit?.element.contains(event.target as Node)) {
        return;
      }
      event.preventDefault();
      const text = normalize(event.clipboardData?.getData('text/plain'));
      // oxlint-disable-next-line typescript/no-deprecated -- the only way to insert text that keeps native undo
      doc.execCommand('insertText', false, text);
    },
    true,
  );
  doc.addEventListener(
    'drop',
    (event) => {
      if (textEdit) {
        event.preventDefault();
      }
    },
    true,
  );
  doc.addEventListener(
    'click',
    (event) => {
      if (tool === 'select') {
        // Editing, not visiting: links and buttons don't navigate, they get selected.
        event.preventDefault();
        event.stopPropagation();
        selectAt(event);
        return;
      }
      if (tool === 'text') {
        event.preventDefault();
        event.stopPropagation();
        if (textEdit && doc.activeElement !== textEdit.element) {
          focusAt(textEdit.element, event.clientX, event.clientY);
        }
        return;
      }
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      const href = link?.getAttribute('href');
      if (!href || href.startsWith('#')) {
        return;
      }
      if (attach) {
        // A real page at a real address: same-site links (and tel:/mailto:) behave exactly as they will live.
        // Other sites refuse to be framed, so they open in a new tab instead of a blank frame.
        const target = new URL(href, doc.location.href);
        if (/^https?:$/.test(target.protocol) && target.origin !== doc.location.origin) {
          event.preventDefault();
          window.open(target.href, '_blank', 'noopener');
        }
        return;
      }
      event.preventDefault();
      const url = new URL(href, 'https://site.invalid/');
      if (url.origin === 'https://site.invalid' && site?.bundle.pages[url.pathname]) {
        navigate(url.pathname);
        if (url.hash) {
          doc.getElementById(url.hash.slice(1))?.scrollIntoView();
        }
        return;
      }
      post('preview:navigation-blocked', { href });
    },
    true,
  );
  doc.addEventListener(
    'keydown',
    (event) => {
      if (textEdit && event.target === textEdit.element) {
        if (event.key === 'Enter') {
          // One line of text: Enter is done, like a form field.
          event.preventDefault();
          textEdit.element.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          const { element } = textEdit;
          finishTextEdit(false);
          element.blur();
        }
        return;
      }
      if (tool === 'select' && selected && (event.key === 'Delete' || event.key === 'Backspace')) {
        // E3.3: focus is in this frame after a click, so the dashboard hears the shortcut from here.
        event.preventDefault();
        post('preview:remove-requested', {});
        return;
      }
      if (tool && event.key === 'Escape') {
        event.preventDefault();
        // E2.4: step out to the parent box or section; past the section, put the tool away.
        if (tool === 'select' && selected) {
          if (!selectParent()) {
            clearSelection(true);
          }
        } else {
          post('preview:tool-exited', {});
        }
      }
    },
    true,
  );
  // Lead forms go live when the site is published; the preview never sends a lead (they're disabled too). Every
  // other form is the project's own (sign in, save a profile, send a message): it must work here, so it reaches its
  // React handler. Stopping every submit here (2026-10-16) left every app in the preview dead, behavior checks too.
  doc.addEventListener(
    'submit',
    (event) => {
      if (event.target instanceof Element && event.target.matches(LEAD_FORM)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  // A form nothing handled would post the preview page itself (a 405 in the frame): keep it in place.
  window.addEventListener('submit', (event) => {
    if (!event.defaultPrevented) {
      event.preventDefault();
    }
  });

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent) {
      return;
    }
    const data = event.data as Partial<Incoming> & { source?: string; v?: number };
    if (data?.source !== SOURCE || data.v !== VERSION || !data.type) {
      return;
    }
    const message = data as Incoming;
    switch (message.type) {
      case 'preview:load-site':
        // Attach mode shows the server's page; there's no bundle to load.
        if (!attach) {
          load(message.payload);
        }
        break;
      case 'preview:history':
        // V2.1: the dashboard can't reach a cross-origin frame's history, so it asks.
        if (message.payload.action === 'back') {
          window.history.back();
        } else if (message.payload.action === 'forward') {
          window.history.forward();
        } else {
          doc.location.reload();
        }
        break;
      case 'preview:navigate':
        navigate(message.payload.path);
        break;
      case 'preview:highlight':
        highlight(message.payload.sectionIds, message.payload.scroll);
        break;
      case 'preview:set-tool':
        setTool(message.payload.tool);
        break;
      case 'preview:editing':
        editing = message.payload.sectionIds;
        applyEditing();
        break;
      case 'preview:select-parent':
        selectParent();
        break;
      case 'preview:clear-selection':
        clearSelection(false);
        reportRect();
        break;
      case 'preview:select-after-render':
        pendingSelect = message.payload;
        break;
      case 'preview:refresh':
        if (attach) {
          requestRefresh(message.payload.contentVersion);
        }
        break;
      case 'preview:text-result':
        textResult(message.payload.id, message.payload.ok, message.payload.contentVersion);
        break;
    }
  });
  if (attach) {
    adopt();
    // CL2.1: an app shows its pages in place; the builder's address bar follows.
    window.addEventListener(APP_NAVIGATED_EVENT, (event) => {
      const next = (event as CustomEvent<{ path?: string }>).detail?.path;
      if (next) {
        post('preview:page-changed', { path: next });
        reportRect();
      }
    });
  }
  post('preview:ready', {});

  /** Attach mode: the page is already on screen; tag it, restore the scroll after a version reload, report it. */
  function adopt() {
    tagLayoutParts(root);
    applyEditing();
    const params = new URLSearchParams(doc.location.search);
    const key = `${SCROLL_KEY}${doc.location.pathname}`;
    const fromUrl = params.get(PREVIEW_SCROLL_PARAM);
    try {
      const saved =
        fromUrl && Number(fromUrl) > 0
          ? fromUrl
          : params.has(PREVIEW_VERSION_PARAM)
            ? sessionStorage.getItem(key)
            : null;
      if (saved) {
        // Instant, not the site's `scroll-behavior: smooth`: a saved change should look like a quiet update, not a
        // scroll down from the top.
        const restore = () =>
          doc.scrollingElement?.scrollTo({ top: Number(saved), behavior: 'instant' });
        restore();
        // Images that load later can grow the page; land on the same spot once they're in, unless the owner moved.
        const early = doc.scrollingElement?.scrollTop ?? 0;
        window.addEventListener(
          'load',
          () => {
            if ((doc.scrollingElement?.scrollTop ?? 0) === early) {
              restore();
            }
          },
          { once: true },
        );
      }
    } catch {
      // Storage can be unavailable; the page just starts at the top.
    }
    window.addEventListener('pagehide', () => {
      try {
        sessionStorage.setItem(key, String(doc.scrollingElement?.scrollTop ?? 0));
      } catch {
        // Nothing to keep.
      }
    });
    const version = Number(
      doc.querySelector<HTMLMetaElement>('meta[name="orngpages-content-version"]')?.content ?? 0,
    );
    shownVersion = version;
    // Fix 4: the dashboard keeps the scroll position, for a reload onto a new preview address.
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    window.addEventListener(
      'scroll',
      () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(
          () => post('preview:scroll', { top: Math.round(doc.scrollingElement?.scrollTop ?? 0) }),
          200,
        );
      },
      { passive: true },
    );
    post('preview:page-changed', { path: doc.location.pathname });
    void (doc.fonts?.ready ?? Promise.resolve()).then(() =>
      post('preview:rendered', { contentVersion: version }),
    );
  }
}
