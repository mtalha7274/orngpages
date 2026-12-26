import { STYLES_PATH } from '@repo/shared';
import {
  EXPORT_README_PATH,
  type ExportTreeResult,
  restoreTailwindImport,
  rewriteUrls,
} from '../../../code/export';
import { README_PATH } from '../../../code/scaffold';
import { gitBlobSha } from '../push';
import { mergeLines } from './merge-lines';
import type { IgnoredPath, PullConflict, PullPlan } from './plan-pull';
import { REPO_IMAGES_DIR } from './repo-paths';

/**
 * GC11.4: from the repo's files back to the project's. The repo holds the export, not the raw files, so what comes in
 * is compared there and then put back: the Tailwind import, the README's place and the photos' addresses. Files nobody
 * changed on GitHub are never touched, so an untouched repo changes nothing, byte for byte.
 */

/** The project's export as the repo would hold it. */
export interface RepoExport {
  /** Path → content id, the images the repo already holds included. */
  shas: ReadonlyMap<string, string>;
  texts: ReadonlyMap<string, string>;
  /** `public/images/…` → the asset's URL in the project. */
  imageUrls: ReadonlyMap<string, string>;
  ownReadme: boolean;
}

/** `heldImages`: path → id of the images the repo holds under its own names. */
export function toRepoExport(
  tree: ExportTreeResult,
  heldImages: ReadonlyMap<string, string> = new Map(),
): RepoExport {
  const shas = new Map<string, string>();
  const texts = new Map<string, string>();
  for (const [path, content] of tree.files) {
    shas.set(path, gitBlobSha(typeof content === 'string' ? Buffer.from(content) : content));
    if (typeof content === 'string') texts.set(path, content);
  }
  for (const path of tree.keptImages) {
    const sha = heldImages.get(path);
    if (sha) shas.set(path, sha);
  }
  return { shas, texts, imageUrls: tree.imageUrls, ownReadme: tree.ownReadme };
}

export interface PullTexts {
  /** Repo path → its new text; null when the file goes. */
  texts: Map<string, string | null>;
  /** Pieced together from both sides: when the site doesn't build with them, the owner picks a side instead. */
  merged: PullConflict[];
  conflicts: PullConflict[];
  ignored: IgnoredPath[];
  blocked: IgnoredPath | null;
}

/** Strict UTF-8 text, or null (another encoding, a binary with a code name). Line endings stay as they are. */
export function decodeText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

const NOT_TEXT = "it isn't UTF-8 text";

function parses(path: string, text: string): boolean {
  if (!path.endsWith('.json')) return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The plan's texts, downloaded (`read`) and merged. */
export async function readPullTexts(
  plan: PullPlan,
  ours: RepoExport,
  read: (sha: string) => Promise<Uint8Array>,
): Promise<PullTexts> {
  const result: PullTexts = {
    texts: new Map(),
    merged: [],
    conflicts: [...plan.conflicts],
    ignored: [],
    blocked: plan.blocked,
  };
  const refuse = (path: string) => {
    if (ours.shas.has(path)) result.blocked ??= { path, reason: NOT_TEXT };
    else result.ignored.push({ path, reason: NOT_TEXT });
  };
  for (const { path, sha } of plan.take) {
    if (sha === null) {
      result.texts.set(path, null);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- one file at a time, so a big commit can't flood memory or GitHub
    const text = decodeText(await read(sha));
    if (text === null) refuse(path);
    else result.texts.set(path, text);
  }
  for (const item of plan.merge) {
    // eslint-disable-next-line no-await-in-loop -- as above
    const theirs = decodeText(await read(item.theirs));
    if (theirs === null) {
      refuse(item.path);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- as above
    const base = decodeText(await read(item.base));
    const text = base === null ? null : mergeLines(base, ours.texts.get(item.path) ?? '', theirs);
    const both: PullConflict = {
      path: item.path,
      change: 'both',
      ours: item.ours,
      theirs: item.theirs,
    };
    if (text === null || !parses(item.path, text)) result.conflicts.push(both);
    else {
      result.texts.set(item.path, text);
      result.merged.push(both);
    }
  }
  return result;
}

/**
 * `/images/team.jpg` in code or CSS: at the start of an address, so `https://example.com/images/x.png` and
 * `${base}/images/x.png` aren't ours.
 */
const IMAGE_REF_RE = /(?<![\w./:}-])\/images\/([A-Za-z0-9_-][A-Za-z0-9._/-]*[A-Za-z0-9_-])/g;

/** The images in `public/images/` that these texts show. */
export function shownImages(
  texts: Iterable<string | null>,
  known: { has(path: string): boolean },
): string[] {
  const shown = new Set<string>();
  for (const text of texts) {
    for (const match of (text ?? '').matchAll(IMAGE_REF_RE)) {
      const path = `${REPO_IMAGES_DIR}${match[1]!}`;
      if (known.has(path)) shown.add(path);
    }
  }
  return [...shown].toSorted();
}

export interface ImportInput {
  /** The project's own files now. */
  project: ReadonlyMap<string, string>;
  ours: RepoExport;
  texts: ReadonlyMap<string, string | null>;
  /** Repo path → asset URL, for every image that came in or is shown by an incoming text. */
  images: ReadonlyMap<string, string>;
}

/** The project's files after the pull. */
export function importIntoProject(input: ImportInput): Map<string, string> {
  const { project, ours, texts, images } = input;
  const next = new Map(project);
  // A photo replaced on GitHub keeps its name there but is a new photo here, wherever it's shown.
  const replaced = new Map<string, string>();
  for (const [path, url] of images) {
    const old = ours.imageUrls.get(path);
    if (old !== undefined && old !== url) replaced.set(old, url);
  }
  rewriteUrls(next, replaced);
  for (const [repoPath, text] of texts) {
    const path = repoPath === EXPORT_README_PATH && ours.ownReadme ? README_PATH : repoPath;
    if (text === null) {
      next.delete(path);
      continue;
    }
    const styled =
      path === STYLES_PATH ? restoreTailwindImport(text, project.get(STYLES_PATH)) : text;
    next.set(
      path,
      styled.replaceAll(IMAGE_REF_RE, (reference, name: string) => {
        const image = `${REPO_IMAGES_DIR}${name}`;
        return images.get(image) ?? ours.imageUrls.get(image) ?? reference;
      }),
    );
  }
  return next;
}
