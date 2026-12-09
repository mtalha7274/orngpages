import type { Readable } from 'node:stream';
import type { CodeExportInfoDto, CodeExportLinkDto } from '@repo/shared';
import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { Repository } from 'typeorm';
import { AdminAuditService } from '../../admin/admin-audit.service';
import type { CurrentUserPayload } from '../../auth/current-user.decorator';
import { TooManyRequestsException } from '../../common/exceptions/too-many-requests.exception';
import { AppConfigService } from '../../config/app-config.service';
import { ProjectEntity } from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { StorageService } from '../../storage/storage.service';
import { CodeStoreService } from '../code-store.service';
import {
  consumeLink,
  EXPORT_CACHE_BUCKET,
  EXPORT_CACHE_TTL_SECONDS,
  EXPORT_LIMITS,
  EXPORT_LINK_TTL_SECONDS,
  type ExportLinkGrant,
  exportCacheKey,
  exportCacheRedisKey,
  storeLink,
} from './export-links';
import { EXPORT_FORMAT_VERSION, exportTree } from './export-tree';
import { EXPORT_IMAGE_LIMIT_BYTES } from './images';
import { firstSiteState } from '../../projects/first-site';
import { exportSecretNames } from './secret-names';
import { exportFileName, safeSlug, zipTree } from './zip';

interface CachedExport {
  versionId: string;
  format: number;
  key: string;
  info: CodeExportInfoDto;
  /** CE6.2: the secret names in it, so adding or removing a secret makes a new zip. */
  secrets?: string;
}

/** CODE-EXPORT-PLAN CE3: the download. Builds the zip once per version (cached a day), hands it out by one-time link. */
@Injectable()
export class CodeExportService {
  private readonly logger = new Logger(CodeExportService.name);
  /** One build per project and version at a time, however many requests ask. */
  private readonly building = new Map<string, Promise<CachedExport>>();

  constructor(
    private readonly store: CodeStoreService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly audit: AdminAuditService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  /** CE4.1: where exported forms post. CLONE-IMPORT-PLAN LF4.3: the owner's own address when they set one. */
  formEndpoint(project: Pick<ProjectEntity, 'id' | 'formEndpointUrl'>): string {
    return (
      project.formEndpointUrl ??
      `${this.config.get('core').APP_URL.replace(/\/+$/, '')}/api/v1/forms/${project.id}`
    );
  }

  async info(project: ProjectEntity, user: CurrentUserPayload): Promise<CodeExportInfoDto> {
    return (await this.current(project, user)).info;
  }

  /** CE3.3: a one-time link (2 minutes) to the current version's zip. */
  async link(project: ProjectEntity, user: CurrentUserPayload): Promise<CodeExportLinkDto> {
    await this.limit('download', project, user);
    const cached = await this.current(project, user);
    const grant: ExportLinkGrant = {
      userId: user.id,
      projectId: project.id,
      versionId: cached.versionId,
      cacheKey: cached.key,
      fileName: exportFileName(project.slug, new Date()),
      impersonationId: user.impersonationId ?? null,
    };
    const token = await storeLink(this.redis, grant);
    // CE3.4: our team downloading an owner's code, signed in as them, is a read of owner data.
    if (user.impersonationId) {
      await this.audit.record({
        action: 'code.export',
        targetType: 'project',
        targetId: project.id,
        after: { impersonationId: user.impersonationId, versionId: cached.versionId },
      });
    }
    return {
      url: `${this.config.get('core').APP_URL.replace(/\/+$/, '')}/api/v1/code-export/${token}`,
      expiresAt: new Date(Date.now() + EXPORT_LINK_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /** The public download: the token is spent on the first request. Null when it's unknown, used or expired. */
  async download(token: string): Promise<{ stream: Readable; fileName: string } | null> {
    const grant = await consumeLink(this.redis, token);
    if (!grant) {
      return null;
    }
    try {
      const stream = await this.storage.getObjectStream(EXPORT_CACHE_BUCKET, grant.cacheKey);
      return { stream, fileName: grant.fileName };
    } catch {
      // Evicted since the link was made: build that version again.
      const project = await this.projects.findOne({ where: { id: grant.projectId } });
      if (!project) {
        return null;
      }
      const files = await this.store.filesAt(project.id, grant.versionId);
      const secretNames = await exportSecretNames(this.projects.manager, project.id);
      const built = await this.build(project, grant.versionId, files, null, secretNames);
      return {
        stream: await this.storage.getObjectStream(EXPORT_CACHE_BUCKET, built.key),
        fileName: grant.fileName,
      };
    }
  }

  /** The cached export of the head version, built when there's none. */
  private async current(project: ProjectEntity, user: CurrentUserPayload): Promise<CachedExport> {
    const { versionId } = await this.store.head(project.id);
    if (!versionId || !(await this.firstSiteReady(project))) {
      throw new ConflictException({
        code: 'EXPORT_NOT_READY',
        message: 'You can download the code after the first build.',
      });
    }
    const raw = await this.redis.get(exportCacheRedisKey(project.id));
    const cached = raw ? (JSON.parse(raw) as CachedExport) : null;
    const secretNames = await exportSecretNames(this.projects.manager, project.id);
    if (
      cached?.versionId === versionId &&
      cached.format === EXPORT_FORMAT_VERSION &&
      (cached.secrets ?? '') === secretNames.join(',') &&
      cached.info.formEndpoint === this.formEndpoint(project)
    ) {
      return cached;
    }
    const flight = `${project.id}:${versionId}:${secretNames.join(',')}:${this.formEndpoint(project)}`;
    let build = this.building.get(flight);
    if (!build) {
      await this.limit('build', project, user);
      build = this.store
        .readFiles(project.id)
        .then((files) => this.build(project, versionId, files, cached, secretNames));
      this.building.set(flight, build);
      void build.finally(() => this.building.delete(flight)).catch(() => undefined);
    }
    return build;
  }

  private async build(
    project: ProjectEntity,
    versionId: string,
    files: ReadonlyMap<string, string>,
    previous: CachedExport | null = null,
    secretNames: readonly string[] = [],
  ): Promise<CachedExport> {
    const tree = await exportTree(files, {
      projectId: project.id,
      secretNames,
      formEndpoint: this.formEndpoint(project),
      assetsBaseUrl: this.config.get('storage').ASSETS_PUBLIC_BASE_URL,
      readAsset: (key) => this.readAsset(project.id, key),
    });
    const zip = zipTree(tree.files, project.slug);
    const key = exportCacheKey(project.id, versionId);
    await this.storage.putObject(EXPORT_CACHE_BUCKET, key, zip, 'application/zip');
    let totalBytes = 0;
    for (const content of tree.files.values()) {
      totalBytes += typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength;
    }
    const cached: CachedExport = {
      versionId,
      format: EXPORT_FORMAT_VERSION,
      key,
      secrets: secretNames.join(','),
      info: {
        versionId,
        slug: safeSlug(project.slug),
        fileCount: tree.files.size,
        imageCount: tree.images.withinLimit ? tree.images.bundled : tree.images.referenced,
        totalBytes,
        imagesBundled: tree.images.withinLimit,
        outsidePages: tree.outsidePages,
        formEndpoint: this.formEndpoint(project),
      },
    };
    await this.redis.set(
      exportCacheRedisKey(project.id),
      JSON.stringify(cached),
      'EX',
      EXPORT_CACHE_TTL_SECONDS,
    );
    if (previous && previous.key !== key) {
      await this.storage
        .deleteObject(EXPORT_CACHE_BUCKET, previous.key)
        .catch((error: unknown) =>
          this.logger.warn(`code_export.stale_delete_failed ${String(error)}`),
        );
    }
    return cached;
  }

  /** CE2.6: only this project's own assets, read from storage with a size cap (never over HTTP). */
  private async readAsset(projectId: string, key: string): Promise<Uint8Array | null> {
    if (!key.startsWith(`assets/${projectId}/`) || key.includes('..')) {
      return null;
    }
    let stream: Readable;
    try {
      stream = await this.storage.getObjectStream('assets', key);
    } catch {
      return null;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      size += buffer.byteLength;
      if (size > EXPORT_IMAGE_LIMIT_BYTES) {
        stream.destroy();
        // Over the whole export's limit on its own: the caller's total says so.
        return new Uint8Array(EXPORT_IMAGE_LIMIT_BYTES + 1);
      }
      chunks.push(buffer);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }

  /** CE3.4: Download waits for the first build (like the Code view and the preview, J10: a build that saved). */
  private async firstSiteReady(project: ProjectEntity): Promise<boolean> {
    return (await firstSiteState(this.projects.manager, project)).ready;
  }

  /** CE3.2: 10 an hour a project, 30 an account (builds and downloads counted apart). */
  private async limit(
    kind: 'build' | 'download',
    project: ProjectEntity,
    user: CurrentUserPayload,
  ): Promise<void> {
    const hour = Math.floor(Date.now() / 3_600_000);
    const count = async (key: string) => {
      const used = await this.redis.incr(key);
      if (used === 1) {
        await this.redis.expire(key, 3_601);
      }
      return used;
    };
    const [perProject, perAccount] = await Promise.all([
      count(`code-export:${kind}:project:${project.id}:${hour}`),
      count(`code-export:${kind}:user:${project.userId}:${hour}`),
    ]);
    if (perProject > EXPORT_LIMITS.perProjectHour || perAccount > EXPORT_LIMITS.perAccountHour) {
      this.logger.warn(
        `code_export.rate_limited kind=${kind} project=${project.id} user=${user.id}`,
      );
      throw new TooManyRequestsException({
        code: 'RATE_LIMITED',
        message: 'That was a lot of downloads in one hour. Please try again a little later.',
      });
    }
  }
}
