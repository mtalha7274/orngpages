import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MAX_UPLOAD_BYTES } from '@repo/shared/assets';
import type { Repository } from 'typeorm';
import { AssetsService } from '../../../assets/assets.service';
import { AssetEntity, type ProjectGitHubLinkEntity } from '../../../database/entities';
import type { RepoExport } from './import-tree';
import type { IgnoredPath, RepoEntry } from './plan-pull';
import { REPO_IMAGES_DIR } from './repo-paths';

export interface BroughtImages {
  /** Repo path → the asset's URL. */
  urls: Map<string, string>;
  /** What the link remembers: path → content id and asset, for images under the repo's own names. */
  imported: Record<string, { sha: string; url: string }>;
  ignored: IgnoredPath[];
  blocked: IgnoredPath | null;
}

/** The type by the first bytes, whatever the name says; the ones an upload takes (never SVG, which can carry scripts). */
export function sniffImage(bytes: Uint8Array): string | null {
  const at = (from: number, to: number) => Buffer.from(bytes.subarray(from, to)).toString('latin1');
  if (at(0, 3) === '\xFF\xD8\xFF') return 'image/jpeg';
  if (at(0, 8) === '\x89PNG\r\n\x1A\n') return 'image/png';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'image/webp';
  if (at(4, 8) === 'ftyp' && ['heic', 'heix', 'hevc', 'mif1', 'msf1'].includes(at(8, 12))) {
    return 'image/heic';
  }
  return null;
}

const altFrom = (path: string) =>
  path
    .split('/')
    .at(-1)!
    .replace(/\.[a-z0-9]+$/i, '')
    .replaceAll(/[-_.]+/g, ' ')
    .trim();

/**
 * GC11.4: images from the repo become the project's own, through the same processing, checks and storage limit as an
 * upload. One already here (we pushed it, or it came in before) is found by its content and never imported twice.
 */
@Injectable()
export class RepoImages {
  constructor(
    private readonly assets: AssetsService,
    @InjectRepository(AssetEntity) private readonly stored: Repository<AssetEntity>,
  ) {}

  async bring(input: {
    link: ProjectGitHubLinkEntity;
    /** `public/images/…` paths that changed or that incoming code shows. */
    paths: readonly string[];
    theirs: ReadonlyMap<string, RepoEntry>;
    ours: RepoExport;
    read: (sha: string) => Promise<Uint8Array>;
    /** Called after each import, so a try that fails later doesn't import it again. */
    remember: (imported: BroughtImages['imported']) => Promise<void>;
  }): Promise<BroughtImages> {
    const { link, theirs, ours } = input;
    const result: BroughtImages = {
      urls: new Map(),
      imported: { ...link.importedImages },
      ignored: [],
      blocked: null,
    };
    const bySha = new Map<string, string>();
    for (const { sha, url } of Object.values(link.importedImages)) bySha.set(sha, url);
    for (const [path, url] of ours.imageUrls) {
      const sha = ours.shas.get(path);
      if (sha) bySha.set(sha, url);
    }
    for (const path of input.paths) {
      const { sha, size } = theirs.get(path)!;
      const known = ours.shas.get(path) === sha ? ours.imageUrls.get(path) : undefined;
      if (known !== undefined) {
        result.urls.set(path, known);
        continue;
      }
      let url = bySha.get(sha) ?? null;
      // eslint-disable-next-line no-await-in-loop -- one image at a time, like uploads
      if (url && !(await this.exists(link.projectId, url))) url = null;
      if (!url) {
        if (size > MAX_UPLOAD_BYTES) continue; // Named when it was new.
        // eslint-disable-next-line no-await-in-loop -- as above
        const outcome = await this.import(link.projectId, path, await input.read(sha));
        if ('reason' in outcome) {
          const refusal = { path, reason: outcome.reason };
          // One the site shows already: taking nothing beats putting the old photo back over theirs.
          if (outcome.stop || ours.shas.has(path)) {
            result.blocked = refusal;
            return result;
          }
          result.ignored.push(refusal);
          continue;
        }
        url = outcome.url;
        bySha.set(sha, url);
        result.imported[path] = { sha, url };
        // eslint-disable-next-line no-await-in-loop -- as above
        await input.remember(result.imported);
      }
      result.imported[path] = { sha, url };
      result.urls.set(path, url);
    }
    for (const [path, { sha }] of Object.entries(result.imported)) {
      if (theirs.get(path)?.sha !== sha) delete result.imported[path];
    }
    return result;
  }

  private async import(
    projectId: string,
    path: string,
    bytes: Uint8Array,
  ): Promise<{ url: string } | { reason: string; stop?: boolean }> {
    const type = sniffImage(bytes);
    if (!type) return { reason: 'only PNG, JPEG, WebP and HEIC images can come in' };
    try {
      const saved = await this.assets.importImageBuffer(
        projectId,
        Buffer.from(bytes),
        type,
        altFrom(path),
      );
      return saved ? { url: saved.url } : { reason: "it isn't an image we can open" };
    } catch (error) {
      // Out of storage: the owner's plan decides, so nothing comes in without them knowing.
      if (error instanceof ConflictException) return { reason: error.message, stop: true };
      throw error;
    }
  }

  private async exists(projectId: string, url: string): Promise<boolean> {
    const id = url.split(`/assets/${projectId}/`)[1]?.split('/')[0];
    return Boolean(id) && this.stored.exists({ where: { id: id!, projectId } });
  }
}

/** For the export: the images the repo holds under its own names, as `tree` has them now. */
export function heldImages(
  imported: ProjectGitHubLinkEntity['importedImages'],
  shaAt: (path: string) => string | undefined,
): { byUrl: Map<string, string>; shas: Map<string, string> } {
  const byUrl = new Map<string, string>();
  const shas = new Map<string, string>();
  for (const [path, { sha, url }] of Object.entries(imported)) {
    if (shaAt(path) !== sha) continue;
    byUrl.set(url, path.slice(REPO_IMAGES_DIR.length));
    shas.set(path, sha);
  }
  return { byUrl, shas };
}
