import {
  type ContentEditOp,
  fileForRegionId,
  isRegionId,
  LAYOUT_PATH,
  SITE_MANIFEST_PATH,
  SiteManifestSchema,
} from '@repo/shared';
import { tagLayoutParts } from './autofix';
import { elementRange, parseSourceRef, removeElement, removeSectionUsage } from './jsx-locate';
import { applyTextEdit, NOT_IN_CODE, replaceTextInSource } from './text-locate';
import { SiteEditError } from './tools/site-edits';
import { hasPhotoBackground, sectionFile, styleSectionSource } from './tools/style-section';

/**
 * Manual content edits (the owner's Content panel): each op finds one spot in the site's code by what the preview
 * showed (the text, link target or image) and rewrites just that spot. Text is found anywhere in the project
 * (`text-locate.ts`). The caller saves the result through the build gate, so a miss or a broken edit never reaches
 * the site.
 */

function escapeRegex(char: string): string {
  return char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const QUOTES = new Set(["'", '"', '`']);

/** A JSX attribute value: a plain string when it's safe, else an expression. */
function attributeValue(value: string): string {
  return /["\\{}]/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`;
}

function pick<T>(items: T[], occurrence: number, what: string): T {
  const item = items[occurrence] ?? (items.length === 1 ? items[0] : undefined);
  if (!item) {
    throw new SiteEditError(
      items.length === 0
        ? `Couldn't find this ${what} in the section's code. It may be generated automatically; ask the AI to change it.`
        : `Couldn't pinpoint this ${what} in the section's code; ask the AI to change it.`,
    );
  }
  return item;
}

/** `name="value"`, `name='value'`, `name={'value'}` or `name={"value"}` for one attribute. */
function attributePattern(name: string, value: string): RegExp {
  const escaped = escapeRegex(value);
  return new RegExp(
    `\\b${name}=(?:"${escaped}"|'${escaped}'|\\{'${escaped}'\\}|\\{"${escaped}"\\}|\\{\`${escaped}\`\\})`,
    'g',
  );
}

function replaceLink(source: string, before: string, after: string, occurrence: number): string {
  const matches = [...source.matchAll(attributePattern('href', before))];
  const match = pick(matches, occurrence, 'link');
  return (
    source.slice(0, match.index) +
    `href=${attributeValue(after.trim())}` +
    source.slice(match.index + match[0].length)
  );
}

/** [start, end) of the opening tag that starts at `start` (`<img …>`), skipping `>` inside `{…}` and strings. */
function tagEnd(source: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) {
      if (char === quote) {
        quote = null;
      }
    } else if (QUOTES.has(char)) {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0) {
      return index + 1;
    }
  }
  throw new SiteEditError("The section's code couldn't be read.");
}

function imageAttributes(op: Extract<ContentEditOp, { kind: 'image' }>): string {
  return [
    `src=${attributeValue(op.src)}`,
    `alt=${attributeValue(op.alt)}`,
    op.width ? `width={${op.width}}` : '',
    op.height ? `height={${op.height}}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

const IMAGE_ATTRIBUTE =
  /\s(?:src|srcSet|sizes|width|height|alt)=(?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})/g;

function replaceImage(source: string, op: Extract<ContentEditOp, { kind: 'image' }>): string {
  if (op.before !== null) {
    const tags = [...source.matchAll(/<img\b/g)]
      .map((match) => [match.index, tagEnd(source, match.index)] as const)
      .filter(([start, end]) => attributePattern('src', op.before!).test(source.slice(start, end)));
    const [start, end] = pick(tags, op.occurrence, 'image');
    const rest = source.slice(start + 4, end).replace(IMAGE_ATTRIBUTE, '');
    return `${source.slice(0, start)}<img ${imageAttributes(op)}${rest}${source.slice(end)}`;
  }
  // An empty placeholder: `<div className="image-missing …">…</div>` becomes the image, keeping its other classes.
  const slots = [...source.matchAll(/className=(["'])([^"']*\bimage-missing\b[^"']*)\1/g)];
  const slot = pick(slots, op.occurrence, 'image placeholder');
  const start = source.lastIndexOf('<', slot.index);
  const tag = /^<([A-Za-z]+)/.exec(source.slice(start))?.[1];
  if (!tag) {
    throw new SiteEditError("The section's code couldn't be read.");
  }
  const openEnd = tagEnd(source, start);
  let end = openEnd;
  if (source[openEnd - 2] !== '/') {
    let depth = 1;
    const tokens = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
    tokens.lastIndex = openEnd;
    for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
      depth += token[0].startsWith('</') ? -1 : 1;
      if (depth === 0) {
        end = token.index + token[0].length;
        break;
      }
    }
    if (depth !== 0) {
      throw new SiteEditError("The section's code couldn't be read.");
    }
  }
  const classes = slot[2]!
    .replace(/\bimage-missing\b/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const className = classes ? ` className="${classes}"` : '';
  return `${source.slice(0, start)}<img ${imageAttributes(op)}${className} loading="lazy" />${source.slice(end)}`;
}

const SPACING_PADDING: Record<string, string> = {
  compact: 'calc(var(--space-section) * 0.55)',
  normal: '',
  roomy: 'calc(var(--space-section) * 1.5)',
};

export function applyContentEdit(source: string, sectionId: string, op: ContentEditOp): string {
  switch (op.kind) {
    case 'text':
      return replaceTextInSource(source, op.before, op.after, op.occurrence);
    case 'link':
      return replaceLink(source, op.before, op.after, op.occurrence);
    case 'image':
      return replaceImage(source, op);
    case 'section-style': {
      const photo = hasPhotoBackground(source, sectionId);
      return styleSectionSource(source, sectionId, {
        ...(photo
          ? { '--overlay': op.background, background: op.background === undefined ? undefined : '' }
          : { background: op.background }),
        color: op.textColor,
        paddingBlock: op.spacing === undefined ? undefined : SPACING_PADDING[op.spacing],
      });
    }
    default:
      // `remove` / `remove-section` span files: `applyContentOps` handles them.
      throw new SiteEditError('That kind of change is not supported.');
  }
}

type LocatedOp = Extract<ContentEditOp, { kind: 'link' | 'image' }>;

/** How many spots in `source` the op could mean (the tapped element's range must hold exactly one). */
function candidates(source: string, op: LocatedOp): number {
  if (op.kind === 'link') {
    return [...source.matchAll(attributePattern('href', op.before))].length;
  }
  return op.before === null
    ? [...source.matchAll(/className=(["'])([^"']*\bimage-missing\b[^"']*)\1/g)].length
    : [...source.matchAll(attributePattern('src', op.before))].length;
}

/** E3.2: apply the op inside the tapped element when it holds exactly one match; `null` to fall back to searching
 * the whole section by occurrence (text that comes from a list, say, lives outside the element's JSX). */
function applyInElement(source: string, sectionId: string, op: LocatedOp): string | null {
  const ref = op.source ? parseSourceRef(op.source) : null;
  const range = ref ? elementRange(source, ref) : null;
  if (!range) {
    return null;
  }
  const [start, end] = range;
  const slice = source.slice(start, end);
  if (candidates(slice, op) !== 1) {
    return null;
  }
  try {
    return (
      source.slice(0, start) +
      applyContentEdit(slice, sectionId, { ...op, occurrence: 0 }) +
      source.slice(end)
    );
  } catch (error) {
    if (error instanceof SiteEditError) {
      return null;
    }
    throw error;
  }
}

/** Where an op that couldn't be placed inside the tapped element is looked for: its section's file, or for a region
 * (CLEAN-APPS-PLAN CL5: a part of an app screen with no section) the file that wrote the tapped element or the
 * region. */
function fallbackFile(
  files: ReadonlyMap<string, string>,
  sectionId: string,
  source: string | undefined,
): string {
  if (!isRegionId(sectionId)) {
    try {
      return sectionFile(files, sectionId);
    } catch (error) {
      // The platform's own screens (sign-in, account) carry section ids no file has.
      throw error instanceof SiteEditError ? new SiteEditError(NOT_IN_CODE) : error;
    }
  }
  const stamped = source ? parseSourceRef(source)?.path : undefined;
  const path = stamped && files.has(stamped) ? stamped : fileForRegionId(files.keys(), sectionId);
  if (!path) {
    throw new SiteEditError(NOT_IN_CODE);
  }
  return path;
}

/** The tapped section's or region's file, or null for the platform's own screens. */
function anchorFile(files: ReadonlyMap<string, string>, sectionId: string, source?: string) {
  try {
    return fallbackFile(files, sectionId, source);
  } catch (error) {
    if (error instanceof SiteEditError) {
      return null;
    }
    throw error;
  }
}

function pageFileFor(files: ReadonlyMap<string, string>, pagePath: string): string | null {
  try {
    const manifest = SiteManifestSchema.parse(JSON.parse(files.get(SITE_MANIFEST_PATH) ?? ''));
    return manifest.pages.find((page) => page.path === pagePath)?.file ?? null;
  } catch {
    return null;
  }
}

/**
 * The owner's Content panel ops applied to the site's files: each op goes to the file that holds what was tapped
 * (the section's file, the page that places it, or wherever the stamped element was written). Returns every file it
 * changed; the caller saves them through the build gate as one version.
 */
export function applyContentOps(
  files: ReadonlyMap<string, string>,
  sectionId: string,
  ops: readonly ContentEditOp[],
): Map<string, string> {
  const changed = new Map<string, string>();
  const read = (path: string) => changed.get(path) ?? files.get(path);
  const current = () => new Map([...files, ...changed]);
  // The preview treats an untagged header or footer in the Layout as a section; tag it in the code to match.
  const layout = files.get(LAYOUT_PATH);
  if (layout !== undefined && (sectionId === 'header' || sectionId === 'footer')) {
    const tagged = tagLayoutParts(layout);
    if (tagged !== layout) {
      changed.set(LAYOUT_PATH, tagged);
    }
  }
  for (const op of ops) {
    if (op.kind === 'remove-section') {
      const result = removeSectionUsage(
        current(),
        sectionFile(current(), sectionId),
        pageFileFor(files, op.pagePath),
      );
      changed.set(result.path, result.content);
      continue;
    }
    if (op.kind === 'remove') {
      const ref = parseSourceRef(op.source);
      const source = ref ? read(ref.path) : undefined;
      if (!ref || source === undefined) {
        throw new SiteEditError(
          'This part of the page just changed. Tap it again and redo your change.',
        );
      }
      changed.set(
        ref.path,
        removeElement(source, { ref, tag: op.tag, iteration: op.iteration, text: op.text }),
      );
      continue;
    }
    if (op.kind === 'text') {
      // The Edit text tool: the words can be written anywhere in the project (text-locate).
      for (const [path, content] of applyTextEdit(
        current(),
        op,
        anchorFile(current(), sectionId, op.source),
      )) {
        changed.set(path, content);
      }
      continue;
    }
    if (op.kind !== 'section-style' && op.source) {
      const path = parseSourceRef(op.source)?.path;
      const source = path ? read(path) : undefined;
      const result = source === undefined ? null : applyInElement(source, sectionId, op);
      if (path && result !== null) {
        changed.set(path, result);
        continue;
      }
    }
    const path = fallbackFile(
      current(),
      sectionId,
      op.kind === 'section-style' ? undefined : op.source,
    );
    changed.set(path, applyContentEdit(read(path)!, sectionId, op));
  }
  return changed;
}
