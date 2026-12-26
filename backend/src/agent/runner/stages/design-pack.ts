import { isLockedPath } from '@repo/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Like, Repository } from 'typeorm';
import { AssetsService } from '../../../assets/assets.service';
import { pexelsSizedUrl } from '../../../assets/pexels-client';
import { type FileEdit, CodeStoreService } from '../../../code/code-store.service';
import { composeSite, recipeFor, seedOf } from '../../../code/blocks';
import { APP_HOME_PATH, APP_STARTER_HOME, isEmptyHome } from '../../../code/packs/app-shared';
import {
  type AppliedPack,
  DESIGN_PACKS,
  type DesignPack,
  homeSections,
  PACK_VERSION_PREFIX,
  type PackPhoto,
  bestFitPack,
  packForDirection,
  packNamed,
  renderPack,
  storePack,
} from '../../../code/packs';
import { signInOnSupabase } from '../../../code/packs/supabase-sign-in';
import { AppConfigService } from '../../../config/app-config.service';
import {
  type AgentRunEntity,
  CodeVersionEntity,
  type ProjectEntity,
} from '../../../database/entities';

/** Photos an app pack's slots take; a website takes what its blocks ask for, up to `MAX_PHOTOS`. */
const PACK_PHOTOS = 4;
const MAX_PHOTOS = 10;

/** What the look is applied for: the owner's words, and whether they sell online (the store's home page recipe). */
export interface LookRequest {
  text: string;
  store: boolean;
}

/**
 * BUILDER-QUALITY-PLAN BQ4.4: a first build starts from a design pack, not the blank starter. The pack's theme, Layout,
 * components and sections are written before the first model call (photos for the business's type filled in, no
 * model needed), and the build adapts them. If anything fails, the build goes on from the starter as before.
 * PROTOTYPE-QUALITY-PLAN PQ5: a website look is its theme only; its Layout and home page are composed from blocks by
 * the recipe for this kind of business and the project's seed, so two bakeries don't get the same page.
 */
@Injectable()
export class RunDesignPack {
  private readonly logger = new Logger(RunDesignPack.name);

  constructor(
    private readonly code: CodeStoreService,
    private readonly assets: AssetsService,
    private readonly config: AppConfigService,
    @InjectRepository(CodeVersionEntity)
    private readonly codeVersions: Repository<CodeVersionEntity>,
  ) {}

  /** The pack this project started from, when one was applied (a first build that was cut short keeps it), with the
   * sections it placed. */
  async applied(projectId: string, request: LookRequest): Promise<AppliedPack | null> {
    const version = await this.codeVersions.findOne({
      where: { projectId, source: 'MIGRATION', summary: Like(`${PACK_VERSION_PREFIX}%`) },
      order: { createdAt: 'DESC' },
      select: { id: true, summary: true },
    });
    const pack = packNamed(version?.summary.slice(PACK_VERSION_PREFIX.length));
    if (!version || !pack) {
      return null;
    }
    return this.placed(pack, await this.code.filesAt(projectId, version.id), request, projectId);
  }

  private placed(
    pack: DesignPack,
    files: ReadonlyMap<string, string>,
    request: LookRequest,
    projectId: string,
  ): AppliedPack {
    if (pack.kind !== 'website') {
      return { ...pack, sections: [], later: [], blocks: [] };
    }
    // The seed makes the composition repeatable, so the blocks are known without being stored.
    const recipe = recipeFor(request.text, request.store);
    return {
      ...pack,
      sections: homeSections(files),
      later: recipe.later,
      blocks: composeSite(pack, recipe, seedOf(projectId)).blocks,
    };
  }

  /** The pack that fits the owner's request best (BQ9: "modern and a bit upscale" is not Playful rounded), else the
   * one for the first of the two random directions that has one. The pack's direction comes first, the other random
   * one second. Null when packs are off or none fits. */
  choose(
    directions: readonly [string, string],
    request = '',
    /** K3.8: the owner sells online. With no look named by what they sell, a store gets a random store look. */
    store = false,
    random: () => number = Math.random,
  ): { pack: DesignPack | null; directions: readonly [string, string] } {
    if (!this.config.get('ai').AI_DESIGN_PACKS) {
      return { pack: null, directions };
    }
    const [first, second] = directions;
    const kind = packForDirection(first)?.kind ?? packForDirection(second)?.kind ?? 'website';
    const pack =
      bestFitPack(kind, request, directions) ??
      (store && kind === 'website' ? storePack(directions, random) : null) ??
      packForDirection(first) ??
      packForDirection(second);
    if (!pack) {
      return { pack: null, directions };
    }
    return {
      pack,
      directions: [pack.direction, pack.direction === first ? second : first],
    };
  }

  /** Writes the pack into a never-built project. The look as placed when it was saved. */
  async apply(
    run: AgentRunEntity,
    project: ProjectEntity,
    pack: DesignPack,
    request: LookRequest,
    /** EB9.4: the app's people sign in on its owner's Supabase. */
    onSupabase = false,
  ): Promise<AppliedPack | null> {
    try {
      const recipe = pack.kind === 'website' ? recipeFor(request.text, request.store) : null;
      const composed = recipe ? composeSite(pack, recipe, seedOf(project.id)) : null;
      const photos = await this.photos(
        project,
        pack,
        composed ? Math.min(Math.max(composed.photos, 1), MAX_PHOTOS) : PACK_PHOTOS,
      );
      const files = renderPack(pack, {
        type: typeLabel(project),
        photos,
        ...(composed ? { files: Object.fromEntries(composed.files) } : {}),
      });
      if (onSupabase && pack.kind === 'app') signInOnSupabase(files);
      const current = await this.code.readFiles(project.id);
      // BUILDER-ENHANCEMENTS J10: an app pack brings components, and a calm starter Home only over an empty one
      // (`<></>`), so a saved app never renders blank; the build writes its screens over it.
      if (pack.kind === 'app' && isEmptyHome(current.get(APP_HOME_PATH))) {
        files.set(APP_HOME_PATH, APP_STARTER_HOME);
      }
      // A website brings its own home page and sections, so the starter's sections go (an unused section fails the
      // structure check). An app pack brings components only; the build writes its screens.
      const replacesPages = pack.kind === 'website' && files.has('src/pages/Home.tsx');
      // CODE-EXPORT-PLAN CE1.13.3: files the owner locked stay as they are; the rest of the pack still goes in.
      const locks = project.codeLockedPaths ?? [];
      // CE1.13.8: a pack brings its own home page and sections, which would leave a locked page or section off the
      // site, so with one locked the pack isn't used and the agent redesigns around it by hand.
      if (
        replacesPages &&
        [...current.keys()].some(
          (path) => /^src\/(?:pages|sections)\//.test(path) && isLockedPath(path, locks),
        )
      ) {
        this.logger.log(
          `agent.pack.skipped runId=${run.id} pack=${pack.id} reason=locked-page-or-section`,
        );
        return null;
      }
      const edits: FileEdit[] = [
        ...[...current.keys()]
          .filter((path) => replacesPages && path.startsWith('src/sections/') && !files.has(path))
          .map((path) => ({ kind: 'delete' as const, path })),
        ...[...files].map(([path, content]) => ({ kind: 'write' as const, path, content })),
      ].filter((edit) => !isLockedPath(edit.path, locks));
      const result = await this.code.applyEdits(project.id, project.userId, edits, {
        source: 'MIGRATION',
        summary: `${PACK_VERSION_PREFIX}${pack.name}`,
        runId: run.id,
      });
      if (!result.ok) {
        this.logger.warn(
          `agent.pack.failed runId=${run.id} pack=${pack.id} ${result.code} ${result.message.slice(0, 300)}`,
        );
        return null;
      }
      this.logger.log(
        `agent.pack.applied runId=${run.id} pack=${pack.id} photos=${photos.length}${
          composed ? ` recipe=${recipe!.kind} blocks=${composed.blocks.join(',')}` : ''
        }`,
      );
      return this.placed(pack, files, request, project.id);
    } catch (error) {
      this.logger.warn(`agent.pack.failed runId=${run.id} pack=${pack.id} ${String(error)}`);
      return null;
    }
  }

  /** Stock photos for the business's own type first, then the pack's own searches. None is fine: empty slots are
   * named by the copy lint and the build fills them. */
  private async photos(
    project: ProjectEntity,
    pack: DesignPack,
    wanted: number,
  ): Promise<PackPhoto[]> {
    const queries = [project.businessType, ...pack.photoQueries].filter(
      (query): query is string => Boolean(query) && query !== 'business',
    );
    const found: PackPhoto[] = [];
    for (const query of queries) {
      if (found.length >= wanted) break;
      // eslint-disable-next-line no-await-in-loop -- one search at a time, usually just the first
      const result = await this.assets.searchStockPhotos(query, 'landscape').catch(() => null);
      for (const item of result?.items ?? []) {
        if (found.length >= wanted) break;
        found.push({
          url: pexelsSizedUrl(item.previewUrl, 800),
          wideUrl: pexelsSizedUrl(item.previewUrl, 1600),
          alt: item.alt ?? '',
        });
      }
    }
    return found;
  }
}

/** "pool cleaning" → "Pool cleaning"; a generic type shows the project's name instead. */
function typeLabel(project: ProjectEntity): string {
  const type = project.businessType?.trim();
  const label = type && type !== 'business' ? type : project.name;
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

/** Every pack's id, for logs and tests. */
export const PACK_IDS = DESIGN_PACKS.map((pack) => pack.id);
