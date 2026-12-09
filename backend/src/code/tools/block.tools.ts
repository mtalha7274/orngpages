import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import type { ToolContext, ToolResult } from '../../chat/tools/agent-tool.interface';
import { BLOCKS, blockById, type BlockSlot, type SectionBlock } from '../blocks';
import { CodeStoreService, type FileEdit } from '../code-store.service';
import { formatCode } from '../convert/format';
import { MutatingCodeTool } from './code.tools';
import { readManifest, SiteEditError } from './site-edits';

const SECTION_SLOTS = [
  'hero',
  'services',
  'story',
  'steps',
  'faq',
  'contact',
  'gallery',
  'cta',
  'testimonials',
  'menu',
  'products',
  'categories',
] as const satisfies readonly BlockSlot[];

const AddBlockInputSchema = z.object({
  slot: z
    .enum(SECTION_SLOTS)
    .optional()
    .describe('Without a block: list the blocks for this kind of section.'),
  block: z.string().max(60).optional().describe('The block to place, by id from the list.'),
  page: z
    .string()
    .max(200)
    .optional()
    .describe('The page to place it on, by path. Default: the home page.'),
  after: z
    .string()
    .max(60)
    .optional()
    .describe(
      'The section component it goes after (e.g. Hero). Default: before the contact section.',
    ),
  texts: z
    .array(z.object({ from: z.string().min(1).max(400), to: z.string().max(2_000) }))
    .max(40)
    .optional()
    .describe(
      "The block's texts, exactly as listed, and this business's words for each. Saves rewriting it after.",
    ),
  photos: z
    .array(
      z.object({
        url: z
          .string()
          .max(1_000)
          .regex(/^https:\/\/[^\s'"<>]+$/, 'An https URL'),
        alt: z.string().max(300),
      }),
    )
    .max(12)
    .optional()
    .describe(
      "Photos for the block's photo spots, in order (from search_stock_photos, or ones the site already has).",
    ),
  reason: z.string().max(300).optional(),
});
type AddBlockInput = z.infer<typeof AddBlockInputSchema>;

/** Keys in a block's data whose strings are code, not copy. */
const NON_COPY_KEYS = new Set([
  'src',
  'alt',
  'href',
  'to',
  'className',
  'icon',
  'id',
  'key',
  'variant',
  'size',
]);
const PHOTO_TOKEN = /\{\{photo(?:\.wide)?\.(\d+)\}\}/g;

/** The block as it's placed for this business: `{{type}}` filled, photo tokens still in. */
function prepared(block: SectionBlock, type: string): string {
  return block.source.replaceAll('{{type}}', type);
}

/**
 * BQ11.3: a block's copy, as the AI sees it in the list and sends back as `texts[].from`: JSX text and the strings
 * in its data (titles, captions, answers), in any language.
 */
export function blockTexts(source: string): string[] {
  const texts = [
    ...[...source.matchAll(/>([^<>{}\n]*\p{L}[^<>{}\n]*)</gu)].map((match) => match[1]!.trim()),
    ...[...source.matchAll(/\b(\w+):\s*'((?:[^'\\\n]|\\.)*)'/g)]
      .filter(([, key, value]) => !NON_COPY_KEYS.has(key!) && /\p{L}/u.test(value!))
      .map((match) => match[2]!),
  ];
  return [...new Set(texts.filter((text) => text.length > 1 && !text.includes('{{')))];
}

/** How many photo spots a block has. */
function photoCount(source: string): number {
  return new Set([...source.matchAll(PHOTO_TOKEN)].map((match) => match[1])).size;
}

function jsString(text: string): string {
  return `'${text
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll(/\s*\n\s*/g, ' ')}'`;
}

function jsxText(text: string): string {
  const flat = text.replaceAll(/\s*\n\s*/g, ' ');
  return /[{}<>]/.test(flat) ? `{${JSON.stringify(flat)}}` : flat;
}

function escapeRe(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One of the block's texts swapped for the owner's, as a string in its data or as JSX text. Null: not found. */
export function replaceBlockText(source: string, from: string, to: string): string | null {
  const literal = `'${from}'`;
  if (source.includes(literal)) {
    return source.replaceAll(literal, () => jsString(to));
  }
  const jsx = new RegExp(`>(\\s*)${escapeRe(from)}(\\s*)<`);
  return jsx.test(source)
    ? source.replace(jsx, (_, before: string, after: string) => `>${before}${jsxText(to)}${after}<`)
    : null;
}

/** Alt text as it can sit in a string or an attribute: no quotes, braces or line breaks. */
function cleanAlt(text: string): string {
  return text.replaceAll(/['"<>{}\\\n]/g, '').trim();
}

/** BQ11.3: photos given with the block fill its spots in order. */
export function fillBlockPhotos(
  source: string,
  photos: readonly { url: string; alt: string }[],
): string {
  return source
    .replaceAll(PHOTO_TOKEN, (token, index: string) => photos[Number(index)]?.url ?? token)
    .replaceAll(/\{\{alt\.(\d+)\}\}/g, (token, index: string) => {
      const photo = photos[Number(index)];
      return photo ? cleanAlt(photo.alt) : token;
    });
}

/** The first free component name: `Gallery`, then `Gallery2`… */
function freeName(name: string, files: ReadonlyMap<string, string>): string {
  let candidate = name;
  for (let n = 2; files.has(`src/sections/${candidate}.tsx`); n += 1) {
    candidate = `${name}${n}`;
  }
  return candidate;
}

/**
 * The page with the section imported and placed: after `after`, else before the contact section, else last. Null
 * when the page's JSX can't be found.
 */
function placedIn(page: string, name: string, after: string | undefined): string | null {
  const imported = `import ${name} from '../sections/${name}';`;
  const lastImport = [...page.matchAll(/^import .*;$/gm)].at(-1);
  const withImport = lastImport
    ? `${page.slice(0, lastImport.index + lastImport[0].length)}\n${imported}${page.slice(lastImport.index + lastImport[0].length)}`
    : `${imported}\n${page}`;
  const tag = `<${name} />`;
  const anchor = after ? new RegExp(`<${after}\\s*/>`).exec(withImport) : null;
  if (anchor) {
    const end = anchor.index + anchor[0].length;
    return `${withImport.slice(0, end)}\n${tag}${withImport.slice(end)}`;
  }
  const contact = /<Contact\s*\/>/.exec(withImport);
  if (contact) {
    return `${withImport.slice(0, contact.index)}${tag}\n${withImport.slice(contact.index)}`;
  }
  const close = withImport.lastIndexOf('</');
  return close === -1 ? null : `${withImport.slice(0, close)}${tag}\n${withImport.slice(close)}`;
}

/**
 * PROTOTYPE-QUALITY-PLAN PQ5.5: the AI builds pages from the block library before writing its own sections. With a
 * slot it lists that slot's blocks; with a block it copies the block into `src/sections/` (source the AI then owns)
 * and places it on the page. Photos start empty, for search_stock_photos.
 */
@Injectable()
@AgentTool()
export class AddBlockTool extends MutatingCodeTool<AddBlockInput> {
  readonly name = 'add_block';
  readonly description =
    "Add a ready-made section from the block library: gallery, cta (call to action), testimonials (the owner's real reviews only), menu (their real menu or prices), faq, steps, services, story, contact, hero, and the store's products and categories. Call it with a slot to list its blocks with their texts and photo spots, then with a block id to place it on a page, giving this business's words (`texts`) and photos (`photos`, from search_stock_photos) in the same call so it arrives finished.";
  readonly input = AddBlockInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: AddBlockInput): string {
    return input.block ? 'Adding a section…' : 'Looking at section designs…';
  }

  override async execute(ctx: ToolContext, input: AddBlockInput): Promise<ToolResult> {
    if (input.block) {
      return super.execute(ctx, input);
    }
    const blocks = BLOCKS.filter(
      (block): block is SectionBlock =>
        block.kind === 'section' && (!input.slot || block.slot === input.slot),
    );
    const type = ctx.project.businessType?.replaceAll(/[{}<>]/g, '') ?? '';
    return {
      ok: true,
      blocks: blocks.map((block) => {
        const source = prepared(block, type);
        const listed: Record<string, unknown> = {
          id: block.id,
          slot: block.slot,
          suits: block.feel === 'any' ? 'any look' : `${block.feel} looks`,
          description: block.description,
        };
        // BQ11.3: only for one slot's list, which stays short.
        if (input.slot) {
          listed.texts = blockTexts(source);
          listed.photos = photoCount(source);
        }
        return listed;
      }),
      next: input.slot
        ? "Call add_block again with the block id that suits this site and where it goes, with this business's words for its texts and a photo for each spot (search_stock_photos first), so it's placed finished."
        : 'Call add_block with a slot to see its blocks and their texts.',
    };
  }

  protected async edits(ctx: ToolContext, input: AddBlockInput, files: Map<string, string>) {
    const block = blockById(input.block ?? '');
    if (!block || block.kind !== 'section') {
      throw new SiteEditError(
        `There's no section block called "${input.block}".`,
        'Call add_block with just a slot to see the blocks.',
      );
    }
    if (block.needsStore && !/"products"\s*:/.test(files.get('app/schema.json') ?? '')) {
      throw new SiteEditError(
        'That block shows the store, which this site has not got yet.',
        'Turn the store on first (enable_capability store).',
      );
    }
    const path = input.page ?? '/';
    const pageFile = readManifest(files).pages.find((page) => page.path === path)?.file;
    const page = pageFile ? files.get(pageFile) : undefined;
    if (!pageFile || page === undefined) {
      throw new SiteEditError(`There's no page at ${path}.`, 'Add it with add_page first.');
    }
    const name = freeName(block.name, files);
    const type = ctx.project.businessType?.replaceAll(/[{}<>]/g, '') ?? '';
    // BQ11.3: the owner's words and photos go in with the block; what's left is listed in `next`.
    let filled = prepared(block, type);
    const missing: string[] = [];
    for (const { from, to } of input.texts ?? []) {
      const next = replaceBlockText(filled, from, to);
      if (next === null) {
        missing.push(from);
      } else {
        filled = next;
      }
    }
    const replaced = new Set((input.texts ?? []).map((text) => text.from));
    const textsLeft = blockTexts(prepared(block, type)).filter((text) => !replaced.has(text));
    const source = fillBlockPhotos(filled, input.photos ?? [])
      .replaceAll(/\{\{photo(?:\.wide)?\.\d+\}\}/g, '')
      .replaceAll(/\{\{alt\.\d+\}\}/g, '')
      .replace(`export default function ${block.name}(`, `export default function ${name}(`);
    const placed = placedIn(page, name, input.after);
    if (placed === null) {
      throw new SiteEditError(`${pageFile} has no JSX to place the section in.`);
    }
    const sectionPath = `src/sections/${name}.tsx`;
    const edits: FileEdit[] = [
      { kind: 'write', path: sectionPath, content: await formatCode(source, sectionPath) },
      { kind: 'write', path: pageFile, content: await formatCode(placed, pageFile) },
    ];
    const photos = /\bsrc(?:=|:\s*)(?:""|'')/.test(source);
    return {
      edits,
      summary: `Added a ${block.slot} section`,
      reason: input.reason,
      extra: {
        file: sectionPath,
        ...(missing.length > 0 ? { textsNotFound: missing } : {}),
        next: [
          ...(textsLeft.length > 0
            ? [
                input.texts?.length
                  ? `Rewrite ${sectionPath}'s other words for this business: ${textsLeft.map((text) => JSON.stringify(text)).join(', ')}`
                  : `Rewrite ${sectionPath}'s words for this business`,
              ]
            : []),
          ...(photos ? ['fill its empty photo src with search_stock_photos'] : []),
          ...(block.ownerFacts
            ? ["fill its list with the owner's own facts only (it shows nothing while empty)"]
            : []),
        ]
          .join('; ')
          .concat('.')
          .replace(/^\.$/, 'Placed finished; nothing left to fill.'),
      },
    };
  }
}
