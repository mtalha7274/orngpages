/* eslint-disable no-await-in-loop -- streams, parts and rows are handled one at a time on purpose: memory stays bounded
   whatever the project's size, and the order is the file's order. */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ClosedNoticeSchema,
  type CompleteImportRequest,
  isManagedPath,
  PACKAGE_FORMAT,
  PACKAGE_LIMITS,
  PACKAGE_MIN_FORMAT,
  PACKAGE_PART_BYTES,
  type PackageAsset,
  PackageAssetSchema,
  type PackageJobDto,
  PackageLeadSchema,
  type PackageManifest,
  PackageManifestSchema,
  PackageProjectSchema,
  PackageRecordSchema,
  PackageRedirectSchema,
  PackageUserSchema,
  PackageVisitorFileSchema,
  packagePartCount,
  readPackagePreamble,
  SearchSettingsSchema,
  SeoSchema,
  SiteSettingsSchema,
  type StartImportRequest,
  ThemeSchema,
} from '@repo/shared';
import {
  CAPABILITY_IDS,
  type CapabilityId,
  RETIRED_CAPABILITIES,
  StoreSettingsSchema,
} from '@repo/shared/app';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager, In, MoreThan } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { tokenHash } from '../apps/runtime/runtime-auth.service';
import { CodeStoreService, type FileEdit } from '../code/code-store.service';
import { AppConfigService } from '../config/app-config.service';
import { ProjectPackageEntity, UserEntity } from '../database/entities';
import { EventBus } from '../events/event-bus.service';
import type { MailTransport } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { sendMailSafely } from '../mail/send-safely';
import { packageImportedEmail } from '../mail/templates/package-emails';
import { ArrivalService } from '../projects/arrival.service';
import { SlugService } from '../projects/slug.service';
import { PREVIOUS_OWNER } from '../project-log/project-log.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { StorageService } from '../storage/storage.service';
import { extractPayload, keyFor, PackageFileError, readPackageFilePreamble } from './package-file';
import {
  type ArrivalIds,
  appAuthOf,
  appSchemaOf,
  arrive,
  prepareRecord,
  prepareUser,
} from './package-import-data';
import {
  type ImportJobData,
  PACKAGE_BUCKET,
  PACKAGE_CONTENT_TYPE,
  PACKAGE_JOBS,
  PACKAGE_TTL_MS,
  PackageProblem,
  packageKey,
  toPackageJobDto,
} from './package-jobs';
import { uuidv7At, uuidv7Time } from './package-links';
import {
  IMAGE_MIME,
  sanitizeImage,
  sanitizeVisitorFile,
  VARIANT_FORMATS,
} from './package-sanitize';
import { PackageZipError, PackageZipReader } from './package-zip';

/** At most this many imports an account has going at once (uploading, queued or working). */
const ACTIVE_IMPORTS = 3;
/** The step a "complete" holds while it checks the file (claims it, so two at once don't both run). */
const CHECKING = 'Checking the file';
const BATCH = 500;

/** One INSERT with many rows; Postgres takes at most 65,535 parameters a statement. */
async function insertRows(
  manager: EntityManager,
  table: string,
  columns: string[],
  rows: unknown[][],
): Promise<void> {
  const perStatement = Math.max(1, Math.floor(60_000 / columns.length));
  for (let at = 0; at < rows.length; at += perStatement) {
    const chunk = rows.slice(at, at + perStatement);
    const params: unknown[] = [];
    const values = chunk.map((row) => {
      const marks = row.map((value) => {
        params.push(value);
        return `$${params.length}`;
      });
      return `(${marks.join(',')})`;
    });
    // eslint-disable-next-line no-await-in-loop
    await manager.query(
      `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(',')}) VALUES ${values.join(',')}`,
      params,
    );
  }
}

const json = (value: unknown) => JSON.stringify(value);

/**
 * SELF-HOSTED-TO-HOSTED OS6.5, OS6.14, OS6.19 to OS6.23, OS6.26: "Import a project". The file comes up in parts
 * (`start`, `putPart`, `complete`), checked against the plan before a byte is sent; the worker reads it into a new
 * project (`run`). The file is untrusted throughout: the zip's limits (S1), images and files re-encoded (S2), records
 * checked against the site's schema with every id new (S3), nothing sent to visitors (S4), the code through the build
 * gate. The project always arrives unpublished; a failure leaves nothing behind.
 */
@Injectable()
export class PackageImportService {
  private readonly logger = new Logger(PackageImportService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
    private readonly code: CodeStoreService,
    private readonly slugs: SlugService,
    private readonly arrival: ArrivalService,
    private readonly events: EventBus,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    @InjectQueue(QUEUE_NAMES.packages) private readonly queue: Queue,
  ) {}

  private rows() {
    return this.dataSource.getRepository(ProjectPackageEntity);
  }

  private async own(userId: string, id: string): Promise<ProjectPackageEntity> {
    const row = await this.rows().findOneBy({ id, userId });
    if (!row) throw new NotFoundException();
    return row;
  }

  async list(userId: string): Promise<PackageJobDto[]> {
    const rows = await this.rows().find({
      where: { userId, direction: 'import' },
      order: { createdAt: 'DESC' },
      take: 20,
    });
    return rows.map(toPackageJobDto);
  }

  async get(userId: string, id: string): Promise<PackageJobDto> {
    return toPackageJobDto(await this.own(userId, id));
  }

  /** `POST /project-imports`: checks the file's numbers first (OS6.26), then opens the upload. */
  async start(userId: string, request: StartImportRequest): Promise<PackageJobDto> {
    const { preamble } = request;
    if (preamble.format > PACKAGE_FORMAT || preamble.format < PACKAGE_MIN_FORMAT) {
      throw new BadRequestException({
        code: 'PACKAGE_VERSION',
        message:
          preamble.format > PACKAGE_FORMAT
            ? 'That project file comes from a newer version. Update this install first, then import it again.'
            : 'That project file is from a version this install no longer reads. Export it again from an updated install.',
      });
    }
    const counts = preamble.counts;
    if (
      counts.codeFiles > PACKAGE_LIMITS.codeFiles ||
      counts.assets > PACKAGE_LIMITS.assets ||
      counts.records > PACKAGE_LIMITS.records ||
      counts.accounts > PACKAGE_LIMITS.accounts ||
      counts.visitorFiles > PACKAGE_LIMITS.visitorFiles ||
      counts.leads > PACKAGE_LIMITS.leads ||
      counts.redirects > PACKAGE_LIMITS.redirects
    ) {
      throw new BadRequestException({
        code: 'PACKAGE_TOO_BIG',
        message: 'That project holds more than one file can move. Contact us to move it.',
      });
    }

    // A retry of the same file within a day picks up the first import (gap 12, §11).
    const earlier = await this.rows().findOne({
      where: {
        userId,
        packageId: preamble.packageId,
        direction: 'import',
        createdAt: MoreThan(new Date(Date.now() - PACKAGE_TTL_MS)),
        status: In(['uploading', 'queued', 'working', 'done']),
      },
      order: { createdAt: 'DESC' },
    });
    if (earlier && (earlier.status !== 'done' || earlier.projectId)) {
      return toPackageJobDto(earlier);
    }

    const active = await this.rows().count({
      where: { userId, direction: 'import', status: In(['uploading', 'queued', 'working']) },
    });
    if (active >= ACTIVE_IMPORTS) {
      throw new ConflictException({
        code: 'TOO_MANY_IMPORTS',
        message: 'You have imports going already. Let them finish, or cancel one, and try again.',
      });
    }

    await this.arrival.assertFits(this.dataSource.manager, userId, {
      records: counts.records,
      accounts: counts.accounts,
      storageBytes: preamble.bytes.assets + preamble.bytes.visitorFiles,
      published: false,
      hasStore: false,
    });

    const row = this.rows().create({
      userId,
      direction: 'import',
      status: 'uploading',
      projectId: null,
      projectName: null,
      packageId: preamble.packageId,
      fileName: request.fileName.slice(0, 200),
      storageKey: null,
      uploadId: null,
      parts: [],
      bytes: request.bytes,
      preamble,
      encrypted: Boolean(preamble.encryption),
      people: preamble.people,
      step: 'Uploading',
      done: 0,
      total: packagePartCount(request.bytes),
      error: null,
      notes: [],
      expiresAt: new Date(Date.now() + PACKAGE_TTL_MS),
    });
    row.id = uuidv7();
    row.storageKey = packageKey(row.id);
    row.uploadId = await this.storage.createMultipart(
      PACKAGE_BUCKET,
      row.storageKey,
      PACKAGE_CONTENT_TYPE,
    );
    await this.rows().save(row);
    this.logger.log(
      `packages.import_started id=${row.id} userId=${userId} bytes=${request.bytes} people=${preamble.people}`,
    );
    return toPackageJobDto(row);
  }

  /** `PUT /project-imports/:id/parts/:n`: one part (OS6.14). Sending a part again replaces it, so a retry is safe. */
  async putPart(
    userId: string,
    id: string,
    n: number,
    body: Buffer,
    sha256: string | undefined,
  ): Promise<PackageJobDto> {
    const row = await this.own(userId, id);
    if (row.status !== 'uploading' || !row.uploadId || !row.storageKey || !row.bytes) {
      throw new ConflictException({
        code: 'UPLOAD_CLOSED',
        message: 'This upload isn’t open any more.',
      });
    }
    const total = packagePartCount(row.bytes);
    if (!Number.isInteger(n) || n < 1 || n > total) throw new BadRequestException('No such part.');
    const expected = n < total ? PACKAGE_PART_BYTES : row.bytes - PACKAGE_PART_BYTES * (total - 1);
    if (body.length !== expected) {
      throw new BadRequestException({
        code: 'PART_SIZE',
        message: 'A part of the file arrived the wrong size. Try the upload again.',
      });
    }
    const digest = createHash('sha256').update(body).digest('hex');
    if (sha256 && sha256.toLowerCase() !== digest) {
      throw new BadRequestException({
        code: 'PART_CHECKSUM',
        message: 'A part of the file was damaged on the way. It will be sent again.',
      });
    }
    const etag = await this.storage.uploadPart(
      PACKAGE_BUCKET,
      row.storageKey,
      row.uploadId,
      n,
      body,
    );
    const saved = await this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOneOrFail(ProjectPackageEntity, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      locked.parts = [
        ...locked.parts.filter((part) => part.n !== n),
        { n, etag, bytes: body.length, sha256: digest },
      ].toSorted((a, b) => a.n - b.n);
      locked.done = locked.parts.length;
      return manager.save(locked);
    });
    return toPackageJobDto(saved);
  }

  /**
   * `POST /project-imports/:id/complete`: every part is in. The file's own preamble is read back from storage and
   * the passphrase checked against it before anything is queued; a wrong one can be tried again. Also "Try again"
   * after a failure, while the file is still kept.
   */
  async complete(
    userId: string,
    id: string,
    request: CompleteImportRequest,
  ): Promise<PackageJobDto> {
    const row = await this.own(userId, id);
    // Two "complete"s at once (a double click, a retried request): one checks the file, the other gets the job back.
    const [claimed] = await this.dataSource.query<unknown[]>(
      `UPDATE project_packages SET step = $2 WHERE id = $1 AND status IN ('uploading', 'failed')
         AND step IS DISTINCT FROM $2 RETURNING id`,
      [id, CHECKING],
    );
    if (!claimed) return toPackageJobDto(await this.own(userId, id));
    try {
      return await this.completeClaimed(row, request);
    } finally {
      // Anything but "queued" (a wrong passphrase, say) lets the owner try again.
      await this.rows().update(
        { id, step: CHECKING, status: In(['uploading', 'failed']) },
        { step: null },
      );
    }
  }

  private async completeClaimed(
    row: ProjectPackageEntity,
    request: CompleteImportRequest,
  ): Promise<PackageJobDto> {
    const { userId, id } = row;
    if (row.status === 'queued' || row.status === 'working' || row.status === 'done') {
      return toPackageJobDto(row);
    }
    if (!['uploading', 'failed'].includes(row.status) || !row.storageKey || !row.bytes) {
      throw new ConflictException({
        code: 'UPLOAD_CLOSED',
        message: 'This upload isn’t open any more.',
      });
    }
    if (row.uploadId) {
      const total = packagePartCount(row.bytes);
      if (row.parts.length !== total) {
        throw new ConflictException({
          code: 'PARTS_MISSING',
          message: 'Some of the file hasn’t arrived yet. Keep the page open while it uploads.',
        });
      }
      await this.storage.completeMultipart(PACKAGE_BUCKET, row.storageKey, row.uploadId, row.parts);
      await this.rows().update(row.id, { uploadId: null });
    }
    const head = await this.storage.headObject(PACKAGE_BUCKET, row.storageKey).catch(() => null);
    if (!head || Number(head.ContentLength) !== row.bytes) {
      await this.fail(row.id, 'The file didn’t arrive whole. Import it again.', true);
      return this.get(userId, id);
    }
    const first = await this.storage.getObjectRange(
      PACKAGE_BUCKET,
      row.storageKey,
      0,
      Math.min(row.bytes, PACKAGE_LIMITS.preambleBytes + 32) - 1,
    );
    const read = readPackagePreamble(first);
    if (!read.ok || read.preamble.packageId !== row.packageId) {
      await this.fail(
        row.id,
        'That isn’t the file the import started with. Import it again.',
        true,
      );
      return this.get(userId, id);
    }
    const job: ImportJobData = { rowId: row.id };
    if (read.preamble.encryption) {
      if (!request.passphrase) {
        throw new BadRequestException({
          code: 'PASSPHRASE_REQUIRED',
          message: 'This file is encrypted. Enter the passphrase shown when it was exported.',
        });
      }
      const key = await keyFor(read.preamble.encryption, request.passphrase);
      if (!key) {
        throw new BadRequestException({
          code: 'WRONG_PASSPHRASE',
          message: 'That passphrase doesn’t open this file. Check it and try again.',
        });
      }
      job.key = key.toString('base64');
    }
    await this.rows().update(row.id, {
      status: 'queued',
      step: 'Waiting to start',
      done: null,
      total: null,
      error: null,
      preamble: read.preamble,
      encrypted: Boolean(read.preamble.encryption),
      people: read.preamble.people,
    });
    await this.queue.add(PACKAGE_JOBS.import, job, {
      jobId: `import-${row.id}-${Date.now()}`,
      attempts: 2,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: true,
    });
    return this.get(userId, id);
  }

  /** `DELETE /project-imports/:id`: stops an upload that isn't being read yet, and drops its file. */
  async cancel(userId: string, id: string): Promise<PackageJobDto> {
    const row = await this.own(userId, id);
    if (row.status === 'working' || row.status === 'done') {
      throw new ConflictException({
        code: 'IMPORT_RUNNING',
        message:
          row.status === 'done'
            ? 'This import is done.'
            : 'The import is already being read; let it finish.',
      });
    }
    await this.dropFile(row);
    await this.rows().update(row.id, {
      status: 'cancelled',
      step: null,
      storageKey: null,
      uploadId: null,
    });
    return this.get(userId, id);
  }

  async dropFile(row: ProjectPackageEntity): Promise<void> {
    if (!row.storageKey) return;
    if (row.uploadId) {
      await this.storage
        .abortMultipart(PACKAGE_BUCKET, row.storageKey, row.uploadId)
        .catch(() => undefined);
    }
    await this.storage.deletePrefix(PACKAGE_BUCKET, `packages/${row.id}/`).catch(() => undefined);
  }

  private async fail(rowId: string, message: string, dropFile: boolean): Promise<void> {
    const row = await this.rows().findOneBy({ id: rowId });
    if (!row) return;
    if (dropFile) await this.dropFile(row);
    await this.rows().update(rowId, {
      status: 'failed',
      step: null,
      done: null,
      total: null,
      error: message,
      ...(dropFile ? { storageKey: null, uploadId: null } : {}),
    });
  }

  private async progress(
    rowId: string,
    step: string,
    done?: number,
    total?: number,
  ): Promise<void> {
    await this.rows().update(rowId, { step, done: done ?? null, total: total ?? null });
  }

  /** A half-made project and its files, after a failure or a worker restart (OS6.22). */
  private async discard(projectId: string): Promise<void> {
    await this.dataSource.query('DELETE FROM projects WHERE id = $1', [projectId]);
    await Promise.allSettled([
      this.storage.deletePrefix('assets', `assets/${projectId}/`),
      this.storage.deletePrefix('sites', `sites/${projectId}/`),
    ]);
  }

  /** The worker: reads the file into a new project. Everything the owner reads comes from `PackageProblem`s. */
  async run(data: ImportJobData): Promise<void> {
    const row = await this.rows().findOneBy({ id: data.rowId });
    if (!row || row.direction !== 'import' || !['queued', 'working'].includes(row.status)) return;
    if (!row.storageKey) {
      await this.fail(row.id, 'The file is gone. Import it again.', false);
      return;
    }
    if (row.projectId) {
      // A worker restart mid-import: start over from a clean slate.
      await this.discard(row.projectId);
      await this.rows().update(row.id, { projectId: null });
    }
    await this.rows().update(row.id, { status: 'working', step: 'Opening the file', error: null });
    const dir = await mkdtemp(join(tmpdir(), 'orngpages-import-'));
    let projectId: string | null = null;
    let reader: PackageZipReader | null = null;
    try {
      const filePath = join(dir, 'project.orngpages');
      await this.storage.downloadToFile(PACKAGE_BUCKET, row.storageKey, filePath);
      const { preamble, payloadOffset } = await readPackageFilePreamble(filePath);
      if (preamble.packageId !== row.packageId) {
        throw new PackageProblem('That isn’t the file the import started with. Import it again.');
      }
      const zipPath = join(dir, 'payload.zip');
      await extractPayload(
        filePath,
        payloadOffset,
        preamble.encryption,
        data.key ? Buffer.from(data.key, 'base64') : null,
        zipPath,
      );
      await rm(filePath, { force: true });
      reader = await PackageZipReader.open(zipPath);
      projectId = await this.read(row, reader);
    } catch (error) {
      // The half-made project (its row is written early, so its folders are never orphans).
      const made = projectId ?? (await this.rows().findOneBy({ id: row.id }))?.projectId ?? null;
      if (made) await this.discard(made).catch(() => undefined);
      const message =
        error instanceof PackageProblem || error instanceof PackageZipError
          ? error.message
          : error instanceof PackageFileError
            ? error.code === 'WRONG_PASSPHRASE'
              ? 'That passphrase doesn’t open this file.'
              : error.code === 'NOT_A_PACKAGE'
                ? 'That isn’t a project file.'
                : 'The file was changed or damaged after it was exported. Export it again.'
            : (error as { response?: { message?: unknown } }).response?.message &&
                typeof (error as { response: { message: unknown } }).response.message === 'string'
              ? (error as { response: { message: string } }).response.message
              : 'The project couldn’t be imported. Try again in a few minutes.';
      this.logger.error(
        `packages.import_failed id=${row.id} ${error instanceof Error ? error.stack : String(error)}`,
      );
      // Keep the file a day so "Try again" (after upgrading, say) doesn't need another upload.
      await this.fail(row.id, message, false);
      await this.rows().update(row.id, { projectId: null });
      const known =
        error instanceof PackageProblem ||
        error instanceof PackageZipError ||
        error instanceof PackageFileError ||
        Boolean((error as { response?: unknown }).response);
      if (!known) throw error;
    } finally {
      reader?.close();
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The file's contents into a new project; returns its id. */
  private async read(row: ProjectPackageEntity, reader: PackageZipReader): Promise<string> {
    const notes: string[] = [];
    await this.progress(row.id, 'Checking the file');
    const manifest = await reader.json('manifest.json', PackageManifestSchema);
    if (manifest.packageId !== row.packageId || manifest.format !== row.preamble?.format) {
      throw new PackageProblem('The file’s contents don’t match its label. Export it again.');
    }
    const project = await reader.json('project.json', PackageProjectSchema);
    const assets = reader.has('assets.json')
      ? await reader.json('assets.json', z.array(PackageAssetSchema).max(PACKAGE_LIMITS.assets))
      : [];
    const redirects = reader.has('redirects.json')
      ? await reader.json(
          'redirects.json',
          z.array(PackageRedirectSchema).max(PACKAGE_LIMITS.redirects),
        )
      : [];
    this.assertCounts(manifest, reader, assets);
    if (!manifest.people && reader.names('jsonl').length + reader.names('visitorFile').length > 0) {
      throw new PackageProblem('The file holds data its label doesn’t mention. Export it again.');
    }

    // Code, managed files left out (made again here).
    const files = new Map<string, string>();
    for (const name of reader.names('code')) {
      const path = name.slice('code/'.length);
      if (isManagedPath(path)) continue;
      files.set(path, await reader.text(name));
    }
    if (files.size === 0) throw new PackageProblem('The file has no site in it.');

    // OS6.26 again, with what the file really holds (the account may also have changed since the upload began).
    const storageBytes = [...reader.entries].reduce(
      (sum, [, value]) =>
        value.kind === 'asset' || value.kind === 'visitorFile'
          ? sum + value.entry.uncompressedSize
          : sum,
      0,
    );
    await this.arrival.assertFits(this.dataSource.manager, row.userId, {
      records: manifest.counts.records,
      accounts: manifest.counts.accounts,
      storageBytes,
      published: false,
      hasStore: false,
    });

    // The project row first (hidden from "Your sites" while the import runs), so its folders are never orphans.
    const projectId = uuidv7();
    const name = await this.freeName(row.userId, project.name);
    const theme = ThemeSchema.safeParse(project.theme);
    if (!theme.success)
      notes.push('The site’s style settings didn’t fit and were reset; its code keeps its look.');
    const ids: ArrivalIds = {
      assets: new Map(),
      all: new Map(),
      assetsBaseUrl: this.config.get('storage').ASSETS_PUBLIC_BASE_URL,
      projectId,
    };
    const capabilities = project.capabilities.filter(
      (id): id is CapabilityId =>
        (CAPABILITY_IDS as readonly string[]).includes(id) &&
        id !== 'chatbot' &&
        !RETIRED_CAPABILITIES.includes(id as CapabilityId),
    );
    if (project.capabilities.includes('chatbot')) {
      notes.push(
        'Connect the chatbot again in the Chatbot tab: its connection stays with the old install.',
      );
    }
    const slug = await this.slugs.generateUnique(project.slug || name);
    await this.dataSource.query(
      `INSERT INTO projects (id, "userId", name, slug, "businessType", theme, "siteSettings", "intakeAnswers",
         "intakeCompletedAt", "firstBuildCompletedAt", capabilities, "codeLockedPaths", status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb, now(), now(), $8, $9, 'DRAFT')`,
      [
        projectId,
        row.userId,
        name,
        slug,
        project.businessType,
        json(theme.success ? theme.data : THEME_PRESETS[0]!.theme),
        json({ businessName: name, socials: {} }),
        capabilities,
        project.codeLockedPaths.filter((path) => !path.includes('..')).slice(0, 200),
      ],
    );
    await this.rows().update(row.id, { projectId, projectName: name });

    // Images (S2): each stored size checked and encoded again, under the new project's folder.
    const assetRows = await this.moveAssets(row.id, reader, assets, ids);
    // Before the code: the build gate checks every image link against the project's own photos.
    await insertRows(
      this.dataSource.manager,
      'assets',
      [
        'id',
        'projectId',
        'kind',
        'status',
        'url',
        'mimeType',
        'width',
        'height',
        'sizeBytes',
        'alt',
        'variants',
        'palette',
        'attribution',
        'stockPhotoId',
        'createdAt',
      ],
      assetRows,
    );

    // Visitor accounts, their uploads and the records (S3, S4).
    const auth = appAuthOf(files);
    const schema = appSchemaOf(files);
    const users = await this.readUsers(reader, manifest, ids, auth, notes);
    const recordIds = await this.recordIds(reader, manifest, ids);
    const visitorFiles = await this.moveVisitorFiles(
      row.id,
      reader,
      manifest,
      projectId,
      ids,
      notes,
    );

    // Links and ids in the code and settings.
    const missing = new Set<string>();
    const edits: FileEdit[] = [...files].map(([path, content]) => ({
      kind: 'write' as const,
      path,
      content: arrive(content, ids, missing) as string,
    }));
    // A new project starts from the starter files; those the site doesn't have go, so it's exactly the old site.
    await this.code.ensureCode(projectId, { source: 'IMPORT', summary: 'Started the project' });
    for (const path of (await this.code.readFiles(projectId)).keys()) {
      if (!files.has(path) && !isManagedPath(path)) edits.push({ kind: 'delete', path });
    }
    const settings = <T>(value: unknown, shape: z.ZodType<T>, fallback: T, what: string): T => {
      const parsed = shape.safeParse(arrive(value, ids, missing));
      if (parsed.success) return parsed.data;
      notes.push(`The ${what} didn’t fit and ${what.endsWith('s') ? 'were' : 'was'} left out.`);
      return fallback;
    };
    const siteSettings = settings(
      {
        ...project.siteSettings,
        businessName: (project.siteSettings.businessName as string) || name,
      },
      SiteSettingsSchema,
      { businessName: name, socials: {} },
      'business details',
    );
    const seo = settings(project.seo, SeoSchema.partial(), {}, 'SEO settings');
    const searchSettings = settings(
      project.searchSettings,
      SearchSettingsSchema.partial(),
      {},
      'search settings',
    );
    const closedNotice = project.closedNotice
      ? settings(project.closedNotice, ClosedNoticeSchema.nullable(), null, '“Closed today” banner')
      : null;
    const storeSettings = project.storeSettings
      ? settings(project.storeSettings, StoreSettingsSchema.nullable(), null, 'store settings')
      : null;
    const formEndpointUrl =
      project.formEndpointUrl && /^https:\/\/[^\s]+$/.test(project.formEndpointUrl)
        ? project.formEndpointUrl
        : null;
    if (missing.size > 0) {
      notes.push(
        `${missing.size} ${missing.size === 1 ? 'image wasn’t' : 'images weren’t'} in the file, so ${missing.size === 1 ? 'it shows' : 'they show'} as missing. Add ${missing.size === 1 ? 'it' : 'them'} again.`,
      );
    }
    const secrets = project.secrets.filter(
      (secret, index, all) => all.findIndex((other) => other.name === secret.name) === index,
    );
    if (secrets.length > 0) {
      notes.push(
        `Fill in ${secrets.length === 1 ? 'the secret' : `${secrets.length} secrets`} this site uses (${secrets
          .slice(0, 4)
          .map((secret) => secret.name)
          .join(', ')}${secrets.length > 4 ? '…' : ''}) in Secrets: values never travel in a file.`,
      );
    }
    if (project.wasPublished) {
      notes.push(
        'It arrives unpublished. The old site stays live where it was until you switch it off there; connect your domain again here when you publish.',
      );
    }

    await this.progress(row.id, 'Saving the project');
    let dropped = 0;
    let leadsSkipped = 0;
    const result = await this.code.applyEdits(projectId, row.userId, edits, {
      source: 'IMPORT',
      summary: `Moved in from ${row.fileName}`,
      userId: row.userId,
      beforePersist: async (manager) => {
        await manager.query(
          `UPDATE projects SET "siteSettings"=$2, seo=$3, "searchSettings"=$4, "closedNotice"=$5, "storeSettings"=$6,
             "formOrigins"=$7, "formEndpointUrl"=$8, "clonedFrom"=$9, "awaitingSecrets"=$10 WHERE id=$1`,
          [
            projectId,
            json(siteSettings),
            json(seo),
            json(searchSettings),
            closedNotice ? json(closedNotice) : null,
            storeSettings ? json(storeSettings) : null,
            project.formOrigins
              .filter((origin) => /^https?:\/\/[^\s/]+$/.test(origin))
              .slice(0, 20),
            formEndpointUrl,
            project.clonedFrom ? json(project.clonedFrom) : null,
            json(
              secrets.map((secret) => ({
                name: secret.name,
                group: secret.group,
                description: secret.description,
              })),
            ),
          ],
        );
        // The app tables' row security binds this connection too: scope it to the new project's live data.
        await manager.query(
          `SELECT set_config('orngpages.project_id', $1, true), set_config('orngpages.env', 'live', true)`,
          [projectId],
        );
        await insertRows(
          manager,
          'app_runtime_state',
          ['projectId', 'env', 'kind', 'key', 'value'],
          [
            ...users.map((user) => [
              projectId,
              'live',
              'user',
              tokenHash(String(user.email).toLowerCase()),
              json(user),
            ]),
            ...visitorFiles.map((file) => [projectId, 'live', 'file', file.id, json(file.value)]),
          ],
        );
        dropped += await this.insertRecords(
          manager,
          reader,
          manifest,
          projectId,
          schema,
          ids,
          recordIds,
        );
        leadsSkipped = await this.insertLeads(manager, reader, manifest, projectId);
        await insertRows(
          manager,
          'site_redirects',
          ['projectId', 'fromPath', 'toPath', 'reason'],
          redirects
            .filter(
              (redirect, index, all) =>
                all.findIndex((other) => other.fromPath === redirect.fromPath) === index,
            )
            .map((redirect) => [projectId, redirect.fromPath, redirect.toPath, redirect.reason]),
        );
        if (project.handoffNote) {
          await manager.query(
            `INSERT INTO project_log_entries (id, "projectId", author, "clientName", kind, text, data)
             VALUES ($1, $2, 'SYSTEM', $3, 'NOTE', $4, '{}'::jsonb)`,
            [uuidv7(), projectId, PREVIOUS_OWNER, project.handoffNote.slice(0, 8_000)],
          );
        }
      },
    });
    if (!result.ok) {
      throw new PackageProblem(
        `The site’s code doesn’t build on this install (${result.message.slice(0, 300)}). Update both installs to the latest version and export it again.`,
      );
    }
    if (dropped > 0) {
      notes.push(
        `${dropped} ${dropped === 1 ? 'value didn’t' : 'values didn’t'} fit the site’s fields (or pointed at records that didn’t move) and ${dropped === 1 ? 'was' : 'were'} left out.`,
      );
    }
    if (leadsSkipped > 0)
      notes.push(
        `${leadsSkipped} empty ${leadsSkipped === 1 ? 'lead was' : 'leads were'} left out.`,
      );
    if (manifest.leftBehind.images > 0) {
      notes.push(
        `${manifest.leftBehind.images} linked ${manifest.leftBehind.images === 1 ? 'image' : 'images'} from other projects stayed behind.`,
      );
    }
    if (!manifest.people)
      notes.push(
        'The file had no customers’ data (leads, records, visitors’ accounts), so none moved.',
      );

    await this.rows().update(row.id, {
      status: 'done',
      step: null,
      done: null,
      total: null,
      notes: notes.slice(0, 20),
      projectId,
      projectName: name,
    });
    await this.dropFile(row);
    await this.rows().update(row.id, { storageKey: null });
    this.logger.log(
      `packages.import_done id=${row.id} projectId=${projectId} userId=${row.userId}`,
    );
    await this.events.publish(row.userId, { type: 'projects.changed' }).catch(() => undefined);
    const owner = await this.dataSource.getRepository(UserEntity).findOneBy({ id: row.userId });
    if (owner) {
      await sendMailSafely(this.mail, {
        to: owner.email,
        subject: 'Your project moved in',
        ...packageImportedEmail(
          name,
          `${this.config.get('core').APP_URL}/projects/${projectId}`,
          notes,
        ),
      });
    }
    return projectId;
  }

  /** The counts the manifest gives must be what the zip holds: a file edited after export is refused. */
  private assertCounts(
    manifest: PackageManifest,
    reader: PackageZipReader,
    assets: PackageAsset[],
  ): void {
    const codeFiles = reader.names('code').length;
    const assetFiles = new Set(reader.names('asset'));
    const listed = assets.flatMap((asset) =>
      asset.variants.map((variant) => `assets/${asset.id}/${variant.file}`),
    );
    if (
      codeFiles !== manifest.counts.codeFiles ||
      codeFiles > PACKAGE_LIMITS.codeFiles ||
      assets.length !== manifest.counts.assets ||
      listed.length !== assetFiles.size ||
      listed.some((name) => !assetFiles.has(name)) ||
      reader.names('visitorFile').length !== manifest.counts.visitorFiles
    ) {
      throw new PackageProblem('The file’s contents don’t match its list. Export it again.');
    }
  }

  /** "Pool Pros", or "Pool Pros (2)" when the account already has one. */
  private async freeName(userId: string, wanted: string): Promise<string> {
    const base = wanted.trim().slice(0, 80) || 'Imported project';
    const taken = new Set(
      (
        await this.dataSource.query<{ name: string }[]>(
          `SELECT name FROM projects WHERE "userId" = $1 AND "deletedAt" IS NULL`,
          [userId],
        )
      ).map((project) => project.name),
    );
    if (!taken.has(base)) return base;
    for (let n = 2; ; n += 1) {
      const name = `${base} (${n})`;
      if (!taken.has(name)) return name;
    }
  }

  private async moveAssets(
    rowId: string,
    reader: PackageZipReader,
    assets: PackageAsset[],
    ids: ArrivalIds,
  ): Promise<unknown[][]> {
    const rows: unknown[][] = [];
    const assetMap = ids.assets as Map<string, string>;
    const all = ids.all as Map<string, string>;
    const seen = new Set<string>();
    for (const [index, asset] of assets.entries()) {
      if (index % 10 === 0) await this.progress(rowId, 'Moving the photos', index, assets.length);
      if (seen.has(asset.id)) continue;
      seen.add(asset.id);
      const newId = uuidv7();
      const variants: { width: number; format: 'webp' | 'jpeg' | 'png'; url: string }[] = [];
      let size = 0;
      for (const variant of asset.variants) {
        const extension = variant.file.split('.').pop()!;
        const format = VARIANT_FORMATS[extension];
        if (!format || format === 'gif' || format !== variant.format) continue;
        const clean = await sanitizeImage(
          await reader.buffer(`assets/${asset.id}/${variant.file}`),
          format,
        );
        if (!clean) continue;
        const key = `assets/${ids.projectId}/${newId}/${variant.file}`;
        await this.storage.putObject('assets', key, clean, IMAGE_MIME[format]);
        size += clean.length;
        variants.push({ width: variant.width, format, url: this.storage.publicUrl(key) });
      }
      if (variants.length === 0) continue;
      assetMap.set(asset.id.toLowerCase(), newId);
      all.set(asset.id.toLowerCase(), newId);
      const primary =
        variants
          .filter((variant) => variant.format === 'webp')
          .toSorted((a, b) => b.width - a.width)[0] ??
        variants.toSorted((a, b) => b.width - a.width)[0]!;
      rows.push([
        newId,
        ids.projectId,
        asset.kind,
        'READY',
        primary.url,
        IMAGE_MIME[primary.format],
        asset.width,
        asset.height,
        size,
        asset.alt,
        json(variants),
        json(asset.palette.filter((color) => /^#[0-9a-f]{3,8}$/i.test(color))),
        asset.attribution ? json(asset.attribution) : null,
        asset.kind === 'STOCK' ? asset.stockPhotoId : null,
        asset.createdAt,
      ]);
    }
    return rows;
  }

  private async readUsers(
    reader: PackageZipReader,
    manifest: PackageManifest,
    ids: ArrivalIds,
    auth: ReturnType<typeof appAuthOf>,
    notes: string[],
  ): Promise<Record<string, unknown>[]> {
    const all = ids.all as Map<string, string>;
    const out: Record<string, unknown>[] = [];
    const emails = new Set<string>();
    let roles = 0;
    let duplicates = 0;
    for await (const user of reader.lines(
      'data/users.jsonl',
      PackageUserSchema,
      manifest.counts.accounts,
    )) {
      const email = user.email.toLowerCase();
      if (emails.has(email) || all.has(user.id.toLowerCase())) {
        duplicates += 1;
        continue;
      }
      emails.add(email);
      const newId = uuidv7At(uuidv7Time(user.id) ?? Date.now());
      all.set(user.id.toLowerCase(), newId);
      const prepared = prepareUser(user, newId, auth);
      if (prepared.roleChanged) roles += 1;
      out.push(prepared.value);
    }
    if (out.length !== manifest.counts.accounts - duplicates) {
      throw new PackageProblem('The file’s contents don’t match its list. Export it again.');
    }
    if (roles > 0)
      notes.push(
        `${roles} visitor ${roles === 1 ? 'account had a role' : 'accounts had roles'} the site doesn’t have, so ${roles === 1 ? 'it got' : 'they got'} the default one.`,
      );
    if (duplicates > 0)
      notes.push(
        `${duplicates} duplicate visitor ${duplicates === 1 ? 'account was' : 'accounts were'} left out.`,
      );
    if (out.length > 0)
      notes.push('Visitors sign in again with an email link; nobody was emailed.');
    return out;
  }

  private async moveVisitorFiles(
    rowId: string,
    reader: PackageZipReader,
    manifest: PackageManifest,
    projectId: string,
    ids: ArrivalIds,
    notes: string[],
  ): Promise<{ id: string; value: Record<string, unknown> }[]> {
    const all = ids.all as Map<string, string>;
    const out: { id: string; value: Record<string, unknown> }[] = [];
    let skipped = 0;
    let index = 0;
    for await (const file of reader.lines(
      'data/files.jsonl',
      PackageVisitorFileSchema,
      manifest.counts.visitorFiles,
    )) {
      index += 1;
      if (index % 25 === 0)
        await this.progress(rowId, 'Moving visitors’ uploads', index, manifest.counts.visitorFiles);
      const owner = all.get(file.owner.toLowerCase());
      const name = `files/${file.id}`;
      if (!owner || !reader.has(name) || all.has(file.id.toLowerCase())) {
        skipped += 1;
        continue;
      }
      const clean = await sanitizeVisitorFile(await reader.buffer(name), file.type);
      if (!clean || clean.length > PACKAGE_LIMITS.visitorFileBytes) {
        skipped += 1;
        continue;
      }
      const newId = uuidv7At(uuidv7Time(file.id) ?? Date.now());
      all.set(file.id.toLowerCase(), newId);
      const key = `sites/${projectId}/app-files/live/${newId}`;
      await this.storage.putObject('sites', key, clean, file.type);
      out.push({
        id: newId,
        value: {
          name: file.name,
          type: file.type,
          key,
          owner,
          size: clean.length,
          ...(file.collection ? { collection: file.collection } : {}),
          // The record's new id (records get theirs first); cleared after if that record isn't written.
          ...(file.recordId && all.has(file.recordId.toLowerCase())
            ? { recordId: all.get(file.recordId.toLowerCase()) }
            : {}),
        },
      });
    }
    if (skipped > 0) {
      notes.push(
        `${skipped} visitor ${skipped === 1 ? 'upload wasn’t' : 'uploads weren’t'} what ${skipped === 1 ? 'it' : 'they'} said, or had no account, and ${skipped === 1 ? 'was' : 'were'} left out.`,
      );
    }
    return out;
  }

  /** First pass over the records: every one gets its new id before any is written, so relations can follow. */
  private async recordIds(
    reader: PackageZipReader,
    manifest: PackageManifest,
    ids: ArrivalIds,
  ): Promise<Set<string>> {
    const all = ids.all as Map<string, string>;
    const moved = new Set<string>();
    for await (const record of reader.lines(
      'data/records.jsonl',
      PackageRecordSchema,
      manifest.counts.records,
    )) {
      const old = record.id.toLowerCase();
      if (all.has(old)) continue;
      const newId = uuidv7();
      all.set(old, newId);
      moved.add(newId);
    }
    return moved;
  }

  private async insertRecords(
    manager: EntityManager,
    reader: PackageZipReader,
    manifest: PackageManifest,
    projectId: string,
    schema: ReturnType<typeof appSchemaOf>,
    ids: ArrivalIds,
    moved: ReadonlySet<string>,
  ): Promise<number> {
    let dropped = 0;
    let skipped = 0;
    const written = new Set<string>();
    const takenSlugs = new Map<string, Set<string>>();
    let batch: unknown[][] = [];
    const flush = async () => {
      await insertRows(
        manager,
        'app_records',
        [
          'id',
          'projectId',
          'env',
          'collection',
          'data',
          'createdBy',
          'slug',
          'position',
          'stock',
          'sample',
          'createdAt',
          'updatedAt',
        ],
        batch,
      );
      batch = [];
    };
    for await (const input of reader.lines(
      'data/records.jsonl',
      PackageRecordSchema,
      manifest.counts.records,
    )) {
      const outcome = prepareRecord(input, schema, ids, moved, takenSlugs);
      dropped += outcome.dropped;
      const record = outcome.record;
      if (!record || written.has(record.id)) {
        skipped += 1;
        continue;
      }
      written.add(record.id);
      batch.push([
        record.id,
        projectId,
        'live',
        record.collection,
        json(record.data),
        record.createdBy,
        record.slug,
        record.position,
        record.stock,
        record.sample,
        record.createdAt,
        record.updatedAt,
      ]);
      if (batch.length >= BATCH) await flush();
    }
    if (batch.length > 0) await flush();
    // A visitor file whose record didn't arrive stays, but no longer points at it.
    await manager.query(
      `UPDATE app_runtime_state f SET value = f.value - 'recordId' - 'collection'
        WHERE f."projectId" = $1 AND f.env = 'live' AND f.kind = 'file' AND f.value ? 'recordId'
          AND NOT EXISTS (SELECT 1 FROM app_records r
                           WHERE r."projectId" = $1 AND r.env = 'live' AND r.id::text = f.value->>'recordId')`,
      [projectId],
    );
    return dropped + skipped;
  }

  /** Leads with their history; a lead with nothing in it is left out (the table refuses one). */
  private async insertLeads(
    manager: EntityManager,
    reader: PackageZipReader,
    manifest: PackageManifest,
    projectId: string,
  ): Promise<number> {
    let skipped = 0;
    let leads: unknown[][] = [];
    let activities: unknown[][] = [];
    const flush = async () => {
      await insertRows(
        manager,
        'contacts',
        [
          'id',
          'projectId',
          'name',
          'email',
          'phone',
          'message',
          'fields',
          'formKey',
          'source',
          'origin',
          'status',
          'notes',
          'submissionCount',
          'lastSubmissionAt',
          'repliedAt',
          'spamAt',
          'reviewRequestedAt',
          'createdAt',
          'updatedAt',
        ],
        leads,
      );
      await insertRows(
        manager,
        'contact_activities',
        ['id', 'contactId', 'type', 'actor', 'data', 'createdAt'],
        activities,
      );
      leads = [];
      activities = [];
    };
    const ACTORS = new Set(['OWNER', 'AI', 'SYSTEM', 'VISITOR']);
    for await (const lead of reader.lines(
      'data/leads.jsonl',
      PackageLeadSchema,
      manifest.counts.leads,
    )) {
      if (
        !lead.name &&
        !lead.email &&
        !lead.phone &&
        !lead.message &&
        !(lead.fields?.length ?? 0)
      ) {
        skipped += 1;
        continue;
      }
      const id = uuidv7At(Date.parse(lead.createdAt) || Date.now());
      leads.push([
        id,
        projectId,
        lead.name,
        lead.email,
        lead.phone,
        lead.message,
        lead.fields ? json(lead.fields) : null,
        lead.formKey,
        lead.source || 'import',
        lead.origin,
        lead.status,
        lead.notes,
        lead.submissionCount,
        lead.lastSubmissionAt,
        lead.repliedAt,
        lead.spamAt,
        lead.reviewRequestedAt,
        lead.createdAt,
        lead.createdAt,
      ]);
      for (const activity of lead.activities) {
        activities.push([
          uuidv7At(Date.parse(activity.createdAt) || Date.now()),
          id,
          activity.type,
          ACTORS.has(activity.actor) ? activity.actor : 'SYSTEM',
          json(activity.data ?? null),
          activity.createdAt,
        ]);
      }
      if (leads.length >= BATCH || activities.length >= BATCH * 4) await flush();
    }
    if (leads.length > 0) await flush();
    return skipped;
  }
}
