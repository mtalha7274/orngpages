import type {
  Asset,
  AssetList,
  ImportImageLinkResponse,
  StockPhotoSearchResponse,
  UploadUrlRequest,
  UploadUrlResponse,
} from '@repo/shared/assets';
import type { RenderAsset } from '@repo/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, In, LessThan, MoreThan, Repository } from 'typeorm';
import { formatAllowanceBytes } from '../apps/usage/app-allowance.service';
import { readOwnerPlan } from '../plans/owner-plan';
import { AppConfigService } from '../config/app-config.service';
import {
  AssetEntity,
  DeploymentEntity,
  CodeVersionEntity,
  ProjectFileEntity,
  ProjectEntity,
} from '../database/entities';
import { EventBus } from '../events/event-bus.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { StorageService, storageKeys } from '../storage/storage.service';
import { collectAssetRefs } from './asset-refs';
import { ImageProcessingService, type ProcessedLogo } from './image-processing.service';
import { fetchPublicImage, LinkError } from '../chat/links/link-reader';
import { PexelsClient, pexelsPhotoId, pexelsSizedUrl } from './pexels-client';
import { TooManyRequestsException } from '../common/exceptions/too-many-requests.exception';
import { hasPlanLimits, ownerAllowance } from '../plans/install-limits';

const UPLOAD_RATE_LIMIT_PER_HOUR = 60;
/** Above this, `confirmUpload` hands processing to the worker instead of doing it inline (B6.1.3). */
const SYNC_PROCESSING_MAX_BYTES = 3 * 1024 * 1024;
const ORPHAN_MAX_AGE_DAYS = 30;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

export type AssetJobData = { projectId: string; assetId: string } | Record<string, never>;

function toAsset(entity: AssetEntity): Asset {
  return {
    id: entity.id,
    kind: entity.kind,
    status: entity.status,
    url: entity.url || null,
    mimeType: entity.mimeType,
    width: entity.width,
    height: entity.height,
    sizeBytes: entity.sizeBytes,
    alt: entity.alt,
    palette: entity.palette,
    createdAt: entity.createdAt.toISOString(),
  };
}

/** An asset as a render reads it (a page's or a deployment snapshot's `assets`); null until it's processed. */
export function toRenderAsset(entity: AssetEntity): RenderAsset | null {
  if (entity.status !== 'READY' || entity.width === null || entity.height === null) {
    return null;
  }
  return {
    id: entity.id,
    url: entity.url,
    alt: entity.alt ?? '',
    width: entity.width,
    height: entity.height,
    variants: entity.variants.map((variant) => ({ width: variant.width, url: variant.url })),
    attribution: entity.attribution
      ? {
          source: 'pexels',
          photographer: entity.attribution.photographer,
          photographerUrl: entity.attribution.photographerUrl,
          sourceUrl: entity.attribution.pexelsUrl,
        }
      : undefined,
  };
}

function encodeCursor(entity: AssetEntity): string {
  return Buffer.from(`${entity.createdAt.toISOString()},${entity.id}`).toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [createdAt, id] = Buffer.from(cursor, 'base64url').toString('utf8').split(',');
  return { createdAt: new Date(createdAt!), id: id! };
}

/** The `Asset.url`/`RenderAsset.url` convenience field: largest WebP variant, since every processed photo
 * has at least one (falls back to the largest of whatever's there, e.g. a logo's PNGs). */
function primaryVariantUrl(variants: { width: number; format: string; url: string }[]): string {
  const webp = variants
    .filter((variant) => variant.format === 'webp')
    .toSorted((a, b) => b.width - a.width);
  if (webp.length > 0) {
    return webp[0]!.url;
  }
  return variants.toSorted((a, b) => b.width - a.width)[0]!.url;
}

@Injectable()
export class AssetsService {
  constructor(
    @InjectRepository(AssetEntity) private readonly assets: Repository<AssetEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(ProjectFileEntity) private readonly files: Repository<ProjectFileEntity>,
    @InjectRepository(CodeVersionEntity) private readonly versions: Repository<CodeVersionEntity>,
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    @InjectQueue(QUEUE_NAMES.assets) private readonly assetQueue: Queue<AssetJobData>,
    private readonly storage: StorageService,
    private readonly imageProcessing: ImageProcessingService,
    private readonly pexels: PexelsClient,
    private readonly events: EventBus,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: AppConfigService,
  ) {}

  /** `POST /projects/:projectId/assets/upload-url` (B6.1.1). */
  async createUploadUrl(projectId: string, request: UploadUrlRequest): Promise<UploadUrlResponse> {
    await this.assertUploadAllowed(projectId, request.sizeBytes);

    const ext = MIME_EXTENSIONS[request.mimeType] ?? 'bin';
    const asset = await this.assets.save(
      this.assets.create({
        projectId,
        kind: request.kind,
        status: 'PENDING',
        mimeType: request.mimeType,
        sizeBytes: request.sizeBytes,
        url: '',
        width: null,
        height: null,
        alt: null,
      }),
    );
    const key = storageKeys.assetOriginal(projectId, asset.id, ext);
    await this.assets.update(asset.id, { storageKey: key });
    return { assetId: asset.id };
  }

  /**
   * `PUT /projects/:projectId/assets/:assetId/file`: the image's bytes, stored where the confirm reads them. Only for
   * an image of this project still waiting for its file, of the type and at most the size it was declared with.
   */
  async receiveUpload(
    projectId: string,
    assetId: string,
    body: unknown,
    contentType: string | undefined,
  ): Promise<void> {
    const asset = await this.assets.findOne({ where: { id: assetId, projectId } });
    if (!asset || asset.status !== 'PENDING' || !asset.storageKey) {
      throw new NotFoundException();
    }
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_UPLOAD', message: 'That image is empty.' });
    }
    const type = contentType?.split(';')[0]?.trim().toLowerCase();
    if (type !== asset.mimeType || body.length > (asset.sizeBytes ?? 0)) {
      throw new BadRequestException({
        code: 'UPLOAD_MISMATCH',
        message: "That image isn't the one this upload was started for. Try again.",
      });
    }
    await this.storage.putObject('assets', asset.storageKey, body, asset.mimeType);
  }

  /** `POST /projects/:projectId/assets` (confirm, B6.1.3). */
  async confirmUpload(projectId: string, assetId: string): Promise<Asset> {
    const asset = await this.assets.findOne({ where: { id: assetId, projectId } });
    if (!asset || !asset.storageKey) {
      throw new NotFoundException();
    }
    if (asset.status !== 'PENDING') {
      return toAsset(asset);
    }

    const head = await this.storage.headObject('assets', asset.storageKey);
    const actualSize = head.ContentLength ?? 0;
    await this.assets.update(asset.id, { sizeBytes: actualSize });

    asset.sizeBytes = actualSize;
    if (actualSize <= SYNC_PROCESSING_MAX_BYTES) {
      const processed = await this.processUpload(projectId, asset);
      return toAsset(processed);
    }

    await this.assetQueue.add('process-upload', { projectId, assetId });
    return toAsset(asset);
  }

  /** The actual sharp pipeline run (B6.2), called inline for small files and from the worker for large ones. */
  async processUpload(projectId: string, asset: AssetEntity): Promise<AssetEntity> {
    if (!asset.storageKey) {
      throw new NotFoundException();
    }
    try {
      const stream = await this.storage.getObjectStream('assets', asset.storageKey);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(chunk as Buffer);
      }
      const original = Buffer.concat(chunks);

      const processed =
        asset.kind === 'LOGO'
          ? await this.imageProcessing.processLogo(projectId, asset.id, original)
          : await this.imageProcessing.processPhoto(projectId, asset.id, original);
      const palette = asset.kind === 'LOGO' ? (processed as ProcessedLogo).palette : [];

      await this.storage.deletePrefix('assets', asset.storageKey);

      const primaryUrl = primaryVariantUrl(processed.variants);
      await this.assets.update(asset.id, {
        status: 'READY',
        url: primaryUrl,
        width: processed.width,
        height: processed.height,
        variants: processed.variants,
        palette,
        storageKey: null,
      });
      const updated = await this.assets.findOneOrFail({ where: { id: asset.id } });
      await this.notifyIfAsync(projectId, updated);
      return updated;
    } catch (error) {
      await this.assets.update(asset.id, { status: 'FAILED' });
      const failed = await this.assets.findOneOrFail({ where: { id: asset.id } });
      await this.notifyIfAsync(projectId, failed);
      throw error;
    }
  }

  private async notifyIfAsync(projectId: string, asset: AssetEntity): Promise<void> {
    if (asset.status !== 'READY' && asset.status !== 'FAILED') {
      return;
    }
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { userId: true },
    });
    if (project) {
      await this.events.publishProject(
        { id: projectId, userId: project.userId },
        {
          type: 'asset.updated',
          projectId,
          assetId: asset.id,
          status: asset.status,
        },
      );
    }
  }

  /** `GET /projects/:projectId/assets` (B6.3.1). */
  async list(projectId: string, cursor: string | null, limit = 30): Promise<AssetList> {
    const qb = this.assets
      .createQueryBuilder('asset')
      .where('asset.projectId = :projectId', { projectId })
      .orderBy('asset.createdAt', 'DESC')
      .addOrderBy('asset.id', 'DESC')
      .take(limit + 1);
    if (cursor) {
      const decoded = decodeCursor(cursor);
      qb.andWhere(
        '(asset.createdAt < :createdAt OR (asset.createdAt = :createdAt AND asset.id < :id))',
        decoded,
      );
    }
    const rows = await qb.getMany();
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    return {
      items: page.map(toAsset),
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]!) : null,
    };
  }

  /** `DELETE /projects/:projectId/assets/:assetId` (B6.3.2). */
  async delete(projectId: string, assetId: string): Promise<void> {
    const asset = await this.assets.findOne({ where: { id: assetId, projectId } });
    if (!asset) {
      throw new NotFoundException();
    }
    const usedIn = await this.referencedIn(projectId, assetId, false);
    if (usedIn.length > 0) {
      throw new ConflictException({
        code: 'ASSET_IN_USE',
        message: 'This image is used on the site. Remove it there first.',
        details: { usedIn },
      });
    }
    if (asset.storageKey) {
      await this.storage.deletePrefix('assets', asset.storageKey);
    }
    await this.storage.deletePrefix('assets', `assets/${projectId}/${assetId}/`);
    await this.assets.delete(asset.id);
  }

  /** Where (if anywhere) `assetId` is referenced: the draft (settings/seo and the site's code), the live
   * deployment and, for cleanup, past code versions (so Undo/restore never brings back a deleted image). Code
   * references images by URL, which contains the asset id. */
  private async referencedIn(
    projectId: string,
    assetId: string,
    includeHistory = true,
  ): Promise<string[]> {
    const usedIn: string[] = [];
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (project) {
      const draftRefs = collectAssetRefs([project.siteSettings, project.seo]);
      // `intakeAnswers.logoAssetId` is a bare id string, not an `{ assetId }` ref, so `collectAssetRefs`
      // (which only recognizes that shape) can't see it — check it directly.
      if (draftRefs.has(assetId) || project.intakeAnswers.logoAssetId === assetId) {
        usedIn.push('draft');
      }
      if (project.activeDeploymentId) {
        const deployment = await this.deployments.findOne({
          where: { id: project.activeDeploymentId },
        });
        if (
          deployment &&
          (collectAssetRefs(deployment.snapshot).has(assetId) ||
            JSON.stringify(deployment.snapshot.code ?? {}).includes(assetId))
        ) {
          usedIn.push('live deployment');
        }
      }
    }
    const pattern = `%${assetId}%`;
    const inCode = await this.files
      .createQueryBuilder('file')
      .where('file.projectId = :projectId AND file.content LIKE :pattern', { projectId, pattern })
      .getExists();
    if (inCode) {
      usedIn.push('draft');
    }
    if (includeHistory) {
      const inHistory = await this.versions
        .createQueryBuilder('version')
        .where('version.projectId = :projectId AND version.files::text LIKE :pattern', {
          projectId,
          pattern,
        })
        .getExists();
      if (inHistory) {
        usedIn.push('history');
      }
    }
    return [...new Set(usedIn)];
  }

  /** Resolves every `{assetId}` ref used by the current draft into render-ready data (B5.7.1's `Page.assets`). */
  async resolveForPage(
    projectId: string,
    siteSettings: unknown,
    seo: unknown,
    sections: { content: unknown }[],
  ): Promise<Record<string, RenderAsset>> {
    const ids = collectAssetRefs([
      siteSettings,
      seo,
      ...sections.map((section) => section.content),
    ]);
    if (ids.size === 0) {
      return {};
    }
    const rows = await this.assets.find({ where: { id: In([...ids]), projectId } });
    const resolved: Record<string, RenderAsset> = {};
    for (const row of rows) {
      const renderAsset = toRenderAsset(row);
      if (renderAsset) {
        resolved[row.id] = renderAsset;
      }
    }
    return resolved;
  }

  // TODO Phase 2: AI logo generation (a prompt-scoped image-generation call producing a candidate logo
  // asset, alongside the existing upload/stock-photo/library paths) would plug in as another method here.

  /** `GET /projects/:projectId/assets/stock-photos` (B6.4.1-2). */
  async searchStockPhotos(
    query: string,
    orientation?: 'landscape' | 'portrait' | 'square',
    size?: 'small' | 'medium' | 'large',
  ): Promise<StockPhotoSearchResponse> {
    this.assertStockPhotos();
    const result = await this.pexels.search({ query, orientation, size });
    return result;
  }

  /** OPEN-SOURCE-PLAN OS2.2.3: a self-hosted install without a Pexels key has no stock photos, and says so. */
  private assertStockPhotos(): void {
    if (!this.config.get('stock').PEXELS_API_KEY) {
      throw new ConflictException({
        code: 'PHOTOS_NOT_SET_UP',
        message:
          "Stock photos aren't set up on this install (no Pexels key on the Keys page). Use the owner's own photos, or none.",
      });
    }
  }

  /** `POST /projects/:projectId/assets/stock-photos/import` (B6.4.3). Deduplicated per project by Pexels id. */
  async importStockPhoto(projectId: string, stockPhotoId: string): Promise<Asset> {
    const existing = await this.assets.findOne({ where: { projectId, stockPhotoId } });
    if (existing) {
      return toAsset(existing);
    }
    this.assertStockPhotos();
    await this.assertStorageQuota(projectId, 0);

    const fetched = await this.pexels.fetchForImport(stockPhotoId);
    if (!fetched) {
      throw new NotFoundException();
    }
    // Again with its real size: the check above only skips the download when storage is already full.
    await this.assertStorageQuota(projectId, fetched.buffer.byteLength);
    const asset = await this.assets.save(
      this.assets.create({
        projectId,
        kind: 'STOCK',
        status: 'PENDING',
        mimeType: fetched.contentType,
        sizeBytes: fetched.buffer.byteLength,
        url: '',
        stockPhotoId,
        attribution: {
          photographer: fetched.photo.photographer,
          photographerUrl: fetched.photo.photographerUrl,
          pexelsUrl: fetched.photo.pexelsUrl,
        },
        alt: fetched.photo.alt || null,
      }),
    );
    const processed = await this.imageProcessing.processPhoto(projectId, asset.id, fetched.buffer);
    const primaryUrl = primaryVariantUrl(processed.variants);
    await this.assets.update(asset.id, {
      status: 'READY',
      url: primaryUrl,
      width: processed.width,
      height: processed.height,
      variants: processed.variants,
    });
    return toAsset(await this.assets.findOneOrFail({ where: { id: asset.id } }));
  }

  /**
   * `POST /projects/:projectId/assets/image-link` (SITE-IMAGES-PLAN J4): an image the owner pastes a link to.
   * - A Pexels link (photo page or image URL) is looked up and used directly, like the agent's stock photos: the
   *   site CSP allows `images.pexels.com`, and the site credits Pexels on its own (J2.3). Nothing is stored.
   * - Any other image is downloaded through the SSRF guards (`fetchPublicImage`: public addresses only, image
   *   types only, 15 MB) and processed into the media library like an upload. Linking it directly wouldn't work:
   *   the site CSP blocks other image hosts, and other hosts change, break or block hotlinking.
   */
  async importImageLink(
    projectId: string,
    link: string,
    alt?: string,
    { kind = 'UPLOAD' }: { kind?: 'UPLOAD' | 'IMPORTED' } = {},
  ): Promise<ImportImageLinkResponse> {
    const pexelsId = pexelsPhotoId(link);
    if (pexelsId) {
      const photo = await this.pexels.getPhoto(pexelsId);
      if (!photo) {
        throw new UnprocessableEntityException({
          code: 'IMAGE_NOT_FOUND',
          message: "Pexels doesn't have that photo any more. Try another link.",
        });
      }
      return {
        src: pexelsSizedUrl(photo.previewUrl, 1600),
        alt: alt?.trim() || photo.alt,
        source: 'pexels',
        assetId: null,
      };
    }

    let fetched: Awaited<ReturnType<typeof fetchPublicImage>>;
    try {
      fetched = await fetchPublicImage(link);
    } catch (error) {
      if (error instanceof LinkError) {
        throw new UnprocessableEntityException({ code: error.code, message: error.message });
      }
      throw error;
    }
    await this.assertStorageQuota(projectId, fetched.buffer.byteLength);
    const asset = await this.assets.save(
      this.assets.create({
        projectId,
        // CLONE-IMPORT-PLAN CN-G2: photos taken from a cloned site are `IMPORTED`, so they can be told apart.
        kind,
        status: 'PENDING',
        mimeType: fetched.contentType,
        sizeBytes: fetched.buffer.byteLength,
        url: '',
        alt: alt?.trim() || null,
      }),
    );
    let processed: Awaited<ReturnType<ImageProcessingService['processPhoto']>>;
    try {
      processed = await this.imageProcessing.processPhoto(projectId, asset.id, fetched.buffer);
    } catch {
      await this.storage.deletePrefix('assets', `assets/${projectId}/${asset.id}/`);
      await this.assets.delete(asset.id);
      throw new UnprocessableEntityException({
        code: 'NOT_AN_IMAGE',
        message: "That image couldn't be opened. Try another link, or download it and upload it.",
      });
    }
    const primaryUrl = primaryVariantUrl(processed.variants);
    await this.assets.update(asset.id, {
      status: 'READY',
      url: primaryUrl,
      width: processed.width,
      height: processed.height,
      variants: processed.variants,
    });
    return { src: primaryUrl, alt: alt?.trim() ?? '', source: 'upload', assetId: asset.id };
  }

  /**
   * CLONE-IMPORT-PLAN IM3.5: an image from an uploaded project (its `public/` folder or an imported file), processed
   * into the media library like an upload and counted against storage. Returns null when it isn't an image sharp can
   * open (nothing is kept then). A `LOGO` (the site icon an owner's AI draws, MCP `set_site_icon`) is processed as the
   * dashboard's logo uploads are: a PNG that keeps its transparency.
   */
  async importImageBuffer(
    projectId: string,
    buffer: Buffer,
    contentType: string,
    alt: string | null,
    kind: 'UPLOAD' | 'IMPORTED' | 'LOGO' = 'IMPORTED',
  ): Promise<{ assetId: string; url: string } | null> {
    await this.assertStorageQuota(projectId, buffer.byteLength);
    const asset = await this.assets.save(
      this.assets.create({
        projectId,
        kind,
        status: 'PENDING',
        mimeType: contentType,
        sizeBytes: buffer.byteLength,
        url: '',
        alt: alt?.trim() || null,
      }),
    );
    let processed: Awaited<ReturnType<ImageProcessingService['processPhoto']>>;
    let palette: string[] = [];
    try {
      if (kind === 'LOGO') {
        const logo = await this.imageProcessing.processLogo(projectId, asset.id, buffer);
        processed = logo;
        palette = logo.palette;
      } else {
        processed = await this.imageProcessing.processPhoto(projectId, asset.id, buffer);
      }
    } catch {
      await this.storage.deletePrefix('assets', `assets/${projectId}/${asset.id}/`);
      await this.assets.delete(asset.id);
      return null;
    }
    const url = primaryVariantUrl(processed.variants);
    await this.assets.update(asset.id, {
      status: 'READY',
      url,
      width: processed.width,
      height: processed.height,
      variants: processed.variants,
      palette,
    });
    return { assetId: asset.id, url };
  }

  /** Nightly orphan cleanup (B6.3.3): assets unreferenced anywhere for 30+ days. Invoked by a repeatable job. */
  async cleanupOrphans(): Promise<number> {
    const cutoff = new Date(Date.now() - ORPHAN_MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
    const candidates = await this.assets.find({
      where: { status: 'READY', createdAt: LessThan(cutoff) },
    });
    let removed = 0;
    for (const asset of candidates) {
      // eslint-disable-next-line no-await-in-loop -- one project's cleanup shouldn't block on another's
      const usedIn = await this.referencedIn(asset.projectId, asset.id);
      if (usedIn.length === 0) {
        // eslint-disable-next-line no-await-in-loop
        await this.storage.deletePrefix('assets', `assets/${asset.projectId}/${asset.id}/`);
        // eslint-disable-next-line no-await-in-loop
        await this.assets.delete(asset.id);
        removed += 1;
      }
    }
    return removed;
  }

  private async assertUploadAllowed(projectId: string, sizeBytes: number): Promise<void> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const recentUploads = await this.assets.count({
      where: { projectId, createdAt: MoreThan(oneHourAgo) },
    });
    if (recentUploads >= UPLOAD_RATE_LIMIT_PER_HOUR) {
      throw new TooManyRequestsException({
        code: 'UPLOAD_RATE_LIMITED',
        message: 'Too many uploads. Try again in a bit.',
      });
    }
    await this.assertStorageQuota(projectId, sizeBytes);
  }

  /**
   * USAGE-PRICING-PLAN UP0.2: the owner's photos count in the plan's storage, with their apps' live files, all projects
   * together. Free (OF1.10) has its one live app's storage for the same.
   */
  private async assertStorageQuota(projectId: string, additionalBytes: number): Promise<void> {
    const plan = await readOwnerPlan(
      this.dataSource,
      { projectId },
      this.config.get('billing').BILLING_ENABLED,
    );
    const limit = ownerAllowance(this.config, 'live', plan).storageBytes;
    const [row] = await this.dataSource.query<{ n: string | null }[]>(
      `SELECT orngpages_owner_usage($1, 'live', 'storage')::text AS n`,
      [projectId],
    );
    if (Number(row?.n ?? 0) + additionalBytes > limit) {
      const amount = formatAllowanceBytes(limit);
      throw new ConflictException({
        code: 'QUOTA_EXCEEDED',
        message: !hasPlanLimits(this.config)
          ? `Your projects have used all ${amount} of storage this install allows (UPLOADS_LIMIT_GB). Delete some photos or files, or raise the limit.`
          : plan
            ? `Your projects have used all ${amount} of your plan's storage. Delete some photos or files, or choose a bigger plan on the Billing page.`
            : `Your projects have used all ${amount} of storage. Delete some photos or files, or choose a plan for more.`,
      });
    }
  }
}
