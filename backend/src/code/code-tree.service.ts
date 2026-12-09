import { SITE_MANIFEST_PATH, SiteManifestSchema } from '@repo/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity } from '../database/entities';
import { CodeStoreService } from './code-store.service';
import { buildTreeView, type CodeTreeView } from './code-tree-view';
import { exportTree } from './export/export-tree';
import { findImageRefs } from './export/images';
import { exportSecretNames } from './export/secret-names';

/** Views kept in memory (per project and version); a version never changes, so they never go stale. */
const CACHE_SIZE = 16;
/** Photos aren't read for the tree: the export gets this marker plus the storage key instead of the bytes. */
const IMAGE_MARKER = 'orngpages-tree-image:';

/** Page files `site.json` lists (protected: remove the page instead of its file). */
export function pageFiles(files: ReadonlyMap<string, string>): string[] {
  try {
    return SiteManifestSchema.parse(JSON.parse(files.get(SITE_MANIFEST_PATH) ?? '')).pages.map(
      (page) => page.file,
    );
  } catch {
    return [];
  }
}

/** CODE-EXPORT-PLAN CE1.4 / CE1.21: the Code view's tree and file contents, built once per version. */
@Injectable()
export class CodeTreeService {
  private readonly logger = new Logger(CodeTreeService.name);
  private readonly cache = new Map<string, Promise<CodeTreeView>>();

  constructor(
    private readonly store: CodeStoreService,
    private readonly config: AppConfigService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  /** The tree at the head version (`versionId` from `store.head`). */
  async view(projectId: string, versionId: string | null): Promise<CodeTreeView> {
    // CE6.2: secret names are in the download's README and .env.example, like the download has them.
    const secretNames = await exportSecretNames(this.projects.manager, projectId);
    // CLONE-IMPORT-PLAN LF4.3: the owner's own form address when they set one.
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, formEndpointUrl: true },
    });
    const formEndpoint =
      project?.formEndpointUrl ??
      `${this.config.get('core').APP_URL.replace(/\/+$/, '')}/api/v1/forms/${projectId}`;
    if (versionId === null) {
      return this.build(projectId, secretNames, formEndpoint);
    }
    const key = `${projectId}:${versionId}:${secretNames.join(',')}:${formEndpoint}`;
    const cached = this.cache.get(key);
    if (cached) {
      // Most recently used goes last.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const built = this.build(projectId, secretNames, formEndpoint);
    this.cache.set(key, built);
    built.then(
      (view) => view.partial && this.cache.delete(key),
      () => this.cache.delete(key),
    );
    while (this.cache.size > CACHE_SIZE) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    return built;
  }

  private async build(
    projectId: string,
    secretNames: readonly string[],
    formEndpoint: string,
  ): Promise<CodeTreeView> {
    const files = await this.store.readFiles(projectId);
    const assetsBaseUrl = this.config.get('storage').ASSETS_PUBLIC_BASE_URL;
    const urls = new Map(
      findImageRefs(files, assetsBaseUrl, projectId).flatMap((ref) =>
        ref.key ? [[ref.key, ref.url] as const] : [],
      ),
    );
    let exported: Map<string, string | Uint8Array> | null = null;
    try {
      const tree = await exportTree(files, {
        projectId,
        secretNames,
        formEndpoint,
        assetsBaseUrl,
        // The photo's key instead of its bytes: the tree shows it from its address.
        readAsset: (key) => Promise.resolve(new TextEncoder().encode(`${IMAGE_MARKER}${key}`)),
      });
      exported = tree.files;
    } catch (error) {
      // The saved files still show; the generated ones come back with the next version.
      this.logger.warn(`code_tree.export_failed project=${projectId} ${String(error)}`);
    }
    return buildTreeView(files, exported, {
      pageFiles: pageFiles(files),
      imageUrl: (data) => {
        const text = new TextDecoder().decode(data);
        return text.startsWith(IMAGE_MARKER)
          ? (urls.get(text.slice(IMAGE_MARKER.length)) ?? null)
          : null;
      },
    });
  }
}
