import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  type ExportPackageRequest,
  type ExportPackageResponse,
  isManagedPath,
  PACKAGE_FORMAT,
  PACKAGE_LIMITS,
  type PackageAsset,
  type PackageCounts,
  type PackageJobDto,
  type PackageLead,
  type PackageManifest,
  type PackageProject,
  type PackageRecord,
  type PackageUser,
  type PackageVisitorFile,
} from '@repo/shared';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { DataSource, In, MoreThan } from 'typeorm';
import { AppDbService } from '../apps/app-db.service';
import type { CurrentUserPayload } from '../auth/current-user.decorator';
import { googleReauthKey } from '../auth/google/google-auth.service';
import { PasswordService } from '../auth/password.service';
import { CodeStoreService } from '../code/code-store.service';
import { TooManyRequestsException } from '../common/exceptions/too-many-requests.exception';
import { AppConfigService } from '../config/app-config.service';
import {
  AgentRunEntity,
  AssetEntity,
  ContactActivityEntity,
  ContactEntity,
  ProjectEntity,
  ProjectLogEntryEntity,
  ProjectPackageEntity,
  SiteRedirectEntity,
  SiteSecretEntity,
  UserEntity,
} from '../database/entities';
import { EditionInfo } from '../edition/ports';
import type { MailTransport } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { sendMailSafely } from '../mail/send-safely';
import { packageExportedEmail } from '../mail/templates/package-emails';
import { QUEUE_NAMES } from '../queue/queue-names';
import { newLinkToken } from '../code/export/export-links';
import { REDIS_CLIENT } from '../redis/redis.module';
import { StorageService } from '../storage/storage.service';
import { newEncryption, newPassphrase, writePackageFile } from './package-file';
import {
  type ExportJobData,
  PACKAGE_BUCKET,
  PACKAGE_CONTENT_TYPE,
  PACKAGE_JOBS,
  PACKAGE_TTL_MS,
  PackageProblem,
  packageKey,
  packageLinkKey,
  toPackageJobDto,
} from './package-jobs';
import { foreignImageLinks, mapStrings, toPackageLinks } from './package-links';
import { JsonlFile, PackageZipWriter } from './package-zip';

const PAGE = 1_000;
const ACTIVE_RUN = ['QUEUED', 'RUNNING', 'AWAITING_APPROVAL'] as const;
/** S11: at most this many exports an account an hour. */
const EXPORTS_PER_HOUR = 10;
const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const VARIANT_FILE_RE = /^[\w-]{1,60}\.(?:webp|jpg|png)$/;

/** A `.orngpages` name: the project's slug and the day. */
export function packageFileName(slug: string, date: Date): string {
  const safe =
    slug
      .toLowerCase()
      .replaceAll(/[^a-z0-9-]+/g, '-')
      .replaceAll(/^-+|-+$/g, '')
      .slice(0, 60) || 'project';
  return `${safe}-${date.toISOString().slice(0, 10)}.orngpages`;
}

/**
 * SELF-HOSTED-TO-HOSTED OS6.2, OS6.5, OS6.17: "Export project". The api checks and queues it (`start`); the worker
 * writes the file (`build`): the saved project as it is now, its images, and, when the owner includes it, people's
 * data (live leads, records, visitors' accounts and uploads), then the file is encrypted with a passphrase shown once.
 */
const iso = (date: Date | null) => (date ? date.toISOString() : null);
/** A lead field's label or value as text (numbers and booleans too; anything else is left empty). */
const asText = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';

@Injectable()
export class PackageExportService {
  private readonly logger = new Logger(PackageExportService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
    private readonly code: CodeStoreService,
    private readonly appDb: AppDbService,
    private readonly passwords: PasswordService,
    private readonly edition: EditionInfo,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    @InjectQueue(QUEUE_NAMES.packages) private readonly queue: Queue,
  ) {}

  /** What people's data a project holds, by kind (live only; the preview's test data never travels). */
  async peopleCounts(
    projectId: string,
  ): Promise<Pick<PackageCounts, 'records' | 'accounts' | 'visitorFiles' | 'leads'>> {
    const [leads, live] = await Promise.all([
      this.dataSource.getRepository(ContactEntity).count({ where: { projectId } }),
      this.appDb.withAppScope(projectId, 'live', async (s) => {
        const [row] = await s.manager.query<{ records: number; accounts: number; files: number }[]>(
          `SELECT
             (SELECT count(*)::int FROM app_records WHERE "projectId"=$1 AND env=$2 AND "deletedAt" IS NULL) AS records,
             (SELECT count(*)::int FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND "expiresAt" IS NULL) AS accounts,
             (SELECT count(*)::int FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='file') AS files`,
          [s.projectId, s.env],
        );
        return row!;
      }),
    ]);
    return { records: live.records, accounts: live.accounts, visitorFiles: live.files, leads };
  }

  /** OS6.18: a project that uses another's data, or whose data another uses, can't move alone. */
  private async assertNotLinked(project: ProjectEntity): Promise<void> {
    const users = await this.dataSource
      .getRepository(ProjectEntity)
      .count({ where: { dataHomeId: project.id } });
    if (project.dataHomeId || users > 0) {
      throw new ConflictException({
        code: 'PROJECT_DATA_LINKED',
        message: project.dataHomeId
          ? 'This project uses another project’s data, so it can’t be exported on its own. Unlink it in Settings first.'
          : 'Another project uses this project’s data, so it can’t be exported on its own. Unlink them in Settings first.',
      });
    }
  }

  /** S11: an export with people's data needs the password, or a Google sign-in from the last 10 minutes. */
  private async confirmIdentity(userId: string, password: string | undefined): Promise<void> {
    const user = await this.dataSource.getRepository(UserEntity).findOneByOrFail({ id: userId });
    if (password !== undefined) {
      if (!user.passwordHash || !(await this.passwords.verify(user.passwordHash, password))) {
        throw new ForbiddenException({
          code: 'INCORRECT_PASSWORD',
          message: "That's not your password.",
        });
      }
      return;
    }
    if ((await this.redis.del(googleReauthKey(userId))) === 0) {
      throw new ForbiddenException({
        code: user.passwordHash ? 'PASSWORD_REQUIRED' : 'REAUTH_REQUIRED',
        message: user.passwordHash
          ? 'Enter your password to export your customers’ data.'
          : 'Sign in with Google again to confirm.',
      });
    }
  }

  private async rateLimit(userId: string): Promise<void> {
    const key = `packages:exports:${userId}:${Math.floor(Date.now() / 3_600_000)}`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, 3_600);
    if (count > EXPORTS_PER_HOUR) {
      throw new TooManyRequestsException({
        code: 'TOO_MANY_EXPORTS',
        message: 'You’ve exported a lot this hour. Try again in a little while.',
      });
    }
  }

  /** `POST /projects/:projectId/package`. Never in an admin's impersonated session (the controller). */
  async start(
    user: CurrentUserPayload,
    project: ProjectEntity,
    request: ExportPackageRequest,
  ): Promise<ExportPackageResponse> {
    if (!project.codeVersionId) {
      throw new ConflictException({
        code: 'EXPORT_NOT_READY',
        message: 'You can export the project once it has a site.',
      });
    }
    await this.assertNotLinked(project);
    const running = await this.dataSource.getRepository(ProjectPackageEntity).findOne({
      where: { projectId: project.id, direction: 'export', status: In(['queued', 'working']) },
    });
    if (running) {
      return { job: toPackageJobDto(running), passphrase: null };
    }
    const people = request.includePeople
      ? Object.values(await this.peopleCounts(project.id)).some((n) => n > 0)
      : false;
    if (people) await this.confirmIdentity(user.id, request.password);
    await this.rateLimit(user.id);

    let passphrase: string | null = null;
    const job: ExportJobData = { rowId: '' };
    if (people) {
      passphrase = newPassphrase();
      const { key, encryption } = await newEncryption(passphrase);
      job.key = key.toString('base64');
      job.encryption = encryption;
    }
    const row = await this.dataSource.getRepository(ProjectPackageEntity).save(
      this.dataSource.getRepository(ProjectPackageEntity).create({
        userId: user.id,
        direction: 'export',
        status: 'queued',
        projectId: project.id,
        projectName: project.name,
        packageId: randomUUID(),
        fileName: packageFileName(project.slug, new Date()),
        storageKey: null,
        uploadId: null,
        parts: [],
        bytes: null,
        preamble: null,
        encrypted: people,
        people,
        step: 'Waiting to start',
        done: null,
        total: null,
        error: null,
        notes: [],
        expiresAt: new Date(Date.now() + PACKAGE_TTL_MS),
      }),
    );
    job.rowId = row.id;
    await this.queue.add(PACKAGE_JOBS.export, job, {
      jobId: `export-${row.id}`,
      attempts: 2,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: true,
    });
    this.logger.log(
      `packages.export_started id=${row.id} projectId=${project.id} userId=${user.id} people=${people}`,
    );
    if (people) {
      await sendMailSafely(this.mail, {
        to: (await this.dataSource.getRepository(UserEntity).findOneByOrFail({ id: user.id }))
          .email,
        subject: 'Your project was exported',
        ...packageExportedEmail(
          project.name,
          new Date(),
          `${this.config.get('core').APP_URL}/projects/${project.id}/settings`,
        ),
      });
    }
    return { job: toPackageJobDto(row), passphrase };
  }

  private async progress(
    rowId: string,
    step: string,
    done?: number,
    total?: number,
  ): Promise<void> {
    await this.dataSource
      .getRepository(ProjectPackageEntity)
      .update(rowId, { step, done: done ?? null, total: total ?? null });
  }

  /** The worker: writes the file and stores it. A `PackageProblem` is shown to the owner as it is. */
  async build(data: ExportJobData): Promise<void> {
    const rows = this.dataSource.getRepository(ProjectPackageEntity);
    const row = await rows.findOneBy({ id: data.rowId });
    if (!row || row.direction !== 'export' || !['queued', 'working'].includes(row.status)) return;
    await rows.update(row.id, { status: 'working', step: 'Reading the project', error: null });
    const dir = await mkdtemp(join(tmpdir(), 'orngpages-export-'));
    try {
      const project = await this.dataSource
        .getRepository(ProjectEntity)
        .findOneBy({ id: row.projectId ?? '' });
      if (!project) throw new PackageProblem('The project was deleted before its file was ready.');
      if (project.userId !== row.userId) {
        throw new PackageProblem('The project moved to another account before its file was ready.');
      }
      await this.assertNotLinked(project).catch((error: unknown) => {
        throw new PackageProblem(
          (error as { response?: { message?: string } }).response?.message ??
            'The project is linked to another.',
        );
      });
      const zipPath = join(dir, 'payload.zip');
      const { manifest, notes } = await this.writeZip(project, row, zipPath, dir);
      await this.progress(row.id, 'Sealing the file');
      const key = data.key ? Buffer.from(data.key, 'base64') : null;
      const preamble = {
        format: manifest.format,
        packageId: manifest.packageId,
        createdAt: manifest.createdAt,
        counts: manifest.counts,
        bytes: manifest.bytes,
        people: manifest.people,
        encryption: data.encryption ?? null,
      };
      const filePath = join(dir, row.fileName);
      const bytes = await writePackageFile(filePath, preamble, zipPath, key);
      if (bytes > PACKAGE_LIMITS.packageBytes) {
        throw new PackageProblem(
          'This project is too big for one file (over 20 GB). Remove photos or files you no longer need, or contact us.',
        );
      }
      await this.progress(row.id, 'Saving the file');
      const key2 = packageKey(row.id);
      await this.storage.uploadFile(PACKAGE_BUCKET, key2, filePath, PACKAGE_CONTENT_TYPE);
      await rows.update(row.id, {
        status: 'done',
        step: null,
        done: null,
        total: null,
        storageKey: key2,
        bytes,
        notes,
        preamble: { ...preamble },
        expiresAt: new Date(Date.now() + PACKAGE_TTL_MS),
      });
      this.logger.log(`packages.export_done id=${row.id} projectId=${project.id} bytes=${bytes}`);
    } catch (error) {
      const message =
        error instanceof PackageProblem
          ? error.message
          : 'The file couldn’t be made. Try again in a few minutes.';
      this.logger.error(
        `packages.export_failed id=${row.id} ${error instanceof Error ? error.stack : String(error)}`,
      );
      await rows.update(row.id, { status: 'failed', step: null, error: message });
      if (!(error instanceof PackageProblem)) throw error;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Everything into the zip; returns the manifest and what the owner should know. */
  private async writeZip(
    project: ProjectEntity,
    row: ProjectPackageEntity,
    zipPath: string,
    dir: string,
  ): Promise<{ manifest: PackageManifest; notes: string[] }> {
    const base = this.config.get('storage').ASSETS_PUBLIC_BASE_URL;
    const toLinks = (value: unknown) =>
      mapStrings(value, (text) => toPackageLinks(text, base, project.id));
    const zip = new PackageZipWriter(zipPath);
    const notes: string[] = [];
    try {
      const running = await this.dataSource
        .getRepository(AgentRunEntity)
        .exists({ where: { projectId: project.id, status: In([...ACTIVE_RUN]) } });
      if (running) {
        notes.push(
          'The AI was still working when you exported: the file has what was saved until then.',
        );
      }

      // Code, without the managed files (made again on arrival).
      await this.progress(row.id, 'Copying the code');
      const files = await this.code.readFiles(project.id);
      const codeTexts: string[] = [];
      let codeFiles = 0;
      for (const [path, content] of [...files].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
        if (isManagedPath(path)) continue;
        codeTexts.push(content);
        zip.text(`code/${path}`, toPackageLinks(content, base, project.id));
        codeFiles += 1;
      }

      // Images: every stored size, straight from storage; links to other projects' images stay behind.
      await this.progress(row.id, 'Copying the photos');
      const assets = await this.dataSource.getRepository(AssetEntity).find({
        where: { projectId: project.id, status: 'READY' },
        order: { createdAt: 'ASC' },
      });
      const stored = new Map(
        (await this.storage.listObjects('assets', `assets/${project.id}/`)).map((object) => [
          object.key,
          object.size,
        ]),
      );
      const packageAssets: PackageAsset[] = [];
      let assetBytes = 0;
      let unreadable = 0;
      const prefix = `${base.replace(/\/+$/, '')}/assets/${project.id}/`;
      for (const asset of assets.slice(0, PACKAGE_LIMITS.assets)) {
        const variants: PackageAsset['variants'] = [];
        for (const variant of asset.variants) {
          if (!variant.url.startsWith(`${prefix}${asset.id}/`)) continue;
          const file = variant.url.slice(`${prefix}${asset.id}/`.length);
          const key = `assets/${project.id}/${asset.id}/${file}`;
          const size = stored.get(key);
          if (
            !VARIANT_FILE_RE.test(file) ||
            size === undefined ||
            size > PACKAGE_LIMITS.assetFileBytes
          )
            continue;
          if (variants.some((entry) => entry.file === file)) continue;
          variants.push({ width: variant.width, format: variant.format, file });
          zip.lazy(
            `assets/${asset.id}/${file}`,
            () => this.storage.getObjectStream('assets', key),
            size,
          );
          assetBytes += size;
        }
        if (variants.length === 0) {
          unreadable += 1;
          continue;
        }
        packageAssets.push({
          id: asset.id,
          kind: asset.kind,
          width: asset.width,
          height: asset.height,
          alt: asset.alt,
          palette: asset.palette.slice(0, 5),
          attribution: asset.attribution,
          stockPhotoId: asset.stockPhotoId,
          createdAt: asset.createdAt.toISOString(),
          variants,
        });
      }
      zip.json('assets.json', packageAssets);

      // Settings.
      const secrets = await this.dataSource.getRepository(SiteSecretEntity).find({
        where: { projectId: project.id },
        select: { id: true, name: true, group: true, description: true },
        order: { name: 'ASC' },
      });
      const note = await this.dataSource.getRepository(ProjectLogEntryEntity).findOne({
        where: { projectId: project.id, kind: 'NOTE' },
        order: { id: 'DESC' },
      });
      const packageProject: PackageProject = {
        name: project.name,
        slug: project.slug,
        businessType: project.businessType,
        theme: toLinks(project.theme) as Record<string, unknown>,
        siteSettings: toLinks(project.siteSettings) as Record<string, unknown>,
        seo: toLinks(project.seo) as Record<string, unknown>,
        searchSettings: project.searchSettings,
        intakeAnswers: toLinks(project.intakeAnswers) as Record<string, unknown>,
        capabilities: project.capabilities,
        codeLockedPaths: project.codeLockedPaths,
        formOrigins: project.formOrigins,
        formEndpointUrl: project.formEndpointUrl,
        closedNotice: project.closedNotice ?? null,
        storeSettings: project.storeSettings ?? null,
        clonedFrom: project.clonedFrom
          ? {
              url: project.clonedFrom.url,
              at: project.clonedFrom.at,
              rightsConfirmed: project.clonedFrom.rightsConfirmed,
            }
          : null,
        // Values never travel; the managed ones (Stripe's) belong to its connection, which is made again.
        secrets: [
          ...secrets
            .filter((secret) => SECRET_NAME_RE.test(secret.name))
            .map((secret) => ({
              name: secret.name,
              group: secret.group,
              description: secret.description,
            })),
          ...(project.awaitingSecrets ?? []).filter(
            (waiting) => !secrets.some((secret) => secret.name === waiting.name),
          ),
        ].slice(0, PACKAGE_LIMITS.secrets),
        handoffNote: note?.text.slice(0, 20_000) ?? null,
        wasPublished: Boolean(project.publishedAt),
      };
      zip.json('project.json', packageProject);

      const redirects = await this.dataSource
        .getRepository(SiteRedirectEntity)
        .find({ where: { projectId: project.id }, take: PACKAGE_LIMITS.redirects });
      zip.json(
        'redirects.json',
        redirects.map((redirect) => ({
          fromPath: redirect.fromPath,
          toPath: redirect.toPath,
          reason: redirect.reason,
        })),
      );

      // People's data, live only, when included.
      const counts: PackageCounts = {
        codeFiles,
        assets: packageAssets.length,
        records: 0,
        accounts: 0,
        visitorFiles: 0,
        leads: 0,
        redirects: redirects.length,
      };
      let visitorFileBytes = 0;
      let storeOrders = 0;
      const foreignInData = new Set<string>();
      if (row.people) {
        await this.progress(row.id, 'Copying records');
        const records = new JsonlFile(join(dir, 'records.jsonl'));
        for await (const record of this.records(project.id)) {
          for (const link of foreignImageLinks([JSON.stringify(record.data)], base, project.id)) {
            foreignInData.add(link);
          }
          await records.write({ ...record, data: toLinks(record.data) });
        }
        await records.close();
        counts.records = records.count;
        if (records.count > 0) zip.file('data/records.jsonl', records.path);

        await this.progress(row.id, 'Copying visitors’ accounts and uploads');
        const { users, files: visitorFiles } = await this.readVisitors(project.id);
        counts.accounts = users.length;
        zip.jsonl('data/users.jsonl', users);
        for (const file of visitorFiles) {
          visitorFileBytes += file.entry.size;
          zip.lazy(
            `files/${file.entry.id}`,
            () => this.storage.getObjectStream('sites', file.key),
            file.entry.size,
          );
        }
        counts.visitorFiles = visitorFiles.length;
        zip.jsonl(
          'data/files.jsonl',
          visitorFiles.map((file) => file.entry),
        );

        await this.progress(row.id, 'Copying leads');
        const leads = new JsonlFile(join(dir, 'leads.jsonl'));
        for await (const lead of this.leads(project.id)) await leads.write(lead);
        await leads.close();
        counts.leads = leads.count;
        if (leads.count > 0) zip.file('data/leads.jsonl', leads.path);

        storeOrders = await this.appDb.withAppScope(project.id, 'live', async (s) => {
          const [found] = await s.manager.query<{ n: number }[]>(
            `SELECT count(*)::int AS n FROM app_orders WHERE "projectId"=$1 AND env=$2`,
            [s.projectId, s.env],
          );
          return found?.n ?? 0;
        });
      }

      const foreign = foreignImageLinks(
        [...codeTexts, JSON.stringify([project.siteSettings, project.seo, project.theme])],
        base,
        project.id,
      );
      for (const link of foreignInData) foreign.add(link);
      const leftImages = foreign.size + unreadable;
      if (leftImages > 0) {
        notes.push(
          `${leftImages} ${leftImages === 1 ? 'image is' : 'images are'} linked from another project or couldn’t be read, so ${leftImages === 1 ? 'it stays' : 'they stay'} behind.`,
        );
      }
      if (storeOrders > 0) {
        notes.push(
          `${storeOrders} store ${storeOrders === 1 ? 'order' : 'orders'} from before the store was removed stay behind.`,
        );
      }
      if (!row.people) {
        notes.push(
          'Your customers’ data (leads, records, visitors’ accounts and uploads) isn’t in this file.',
        );
      }
      const secretCount = packageProject.secrets.length;
      if (secretCount > 0) {
        notes.push(
          `${secretCount} ${secretCount === 1 ? 'secret goes' : 'secrets go'} by name only: fill in ${secretCount === 1 ? 'its value' : 'their values'} after the import.`,
        );
      }

      const manifest: PackageManifest = {
        format: PACKAGE_FORMAT,
        packageId: row.packageId,
        createdAt: new Date().toISOString(),
        counts,
        bytes: { assets: assetBytes, visitorFiles: visitorFileBytes },
        people: row.people,
        source: {
          edition: this.edition.name,
          release: await this.release(),
          projectId: project.id,
          assetsBaseUrl: base,
        },
        project: { name: project.name, slug: project.slug },
        leftBehind: { storeOrders, images: leftImages },
      };
      zip.json('manifest.json', manifest);
      await this.progress(row.id, 'Packing');
      await zip.finish();
      return { manifest, notes };
    } catch (error) {
      await zip.finish().catch(() => undefined);
      throw error;
    }
  }

  private async release(): Promise<string | null> {
    try {
      const [row] = await this.dataSource.query<{ name: string }[]>(
        'SELECT name FROM typeorm_migrations ORDER BY timestamp DESC LIMIT 1',
      );
      return row?.name ?? null;
    } catch {
      return null;
    }
  }

  /** Live records, a page at a time. */
  private async *records(projectId: string): AsyncGenerator<PackageRecord> {
    let after = '00000000-0000-0000-0000-000000000000';
    let seen = 0;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const page = await this.appDb.withAppScope(projectId, 'live', (s) =>
        s.manager.query<
          {
            id: string;
            collection: string;
            data: Record<string, unknown>;
            createdBy: string | null;
            position: number;
            stock: number | null;
            sample: boolean;
            createdAt: Date;
            updatedAt: Date;
          }[]
        >(
          `SELECT id, collection, data, "createdBy", position, stock, sample, "createdAt", "updatedAt"
             FROM app_records WHERE "projectId"=$1 AND env=$2 AND "deletedAt" IS NULL AND id > $3
            ORDER BY id LIMIT ${PAGE}`,
          [s.projectId, s.env, after],
        ),
      );
      for (const record of page) {
        seen += 1;
        if (seen > PACKAGE_LIMITS.records) {
          throw new PackageProblem(
            'This project has more records than one file holds. Contact us to move it.',
          );
        }
        yield {
          id: record.id,
          collection: record.collection,
          data: record.data,
          createdBy: record.createdBy,
          position: Number.isFinite(record.position) ? record.position : 0,
          stock: record.stock,
          sample: record.sample,
          createdAt: new Date(record.createdAt).toISOString(),
          updatedAt: new Date(record.updatedAt).toISOString(),
        };
      }
      if (page.length < PAGE) return;
      after = page.at(-1)!.id;
    }
  }

  /** Visitors' accounts (no sessions, no tokens) and their uploads, live; AI test accounts (they expire) left out. */
  private async readVisitors(
    projectId: string,
  ): Promise<{ users: PackageUser[]; files: { entry: PackageVisitorFile; key: string }[] }> {
    return this.appDb.withAppScope(projectId, 'live', async (s) => {
      const rows = await s.manager.query<
        { kind: string; key: string; value: Record<string, unknown> }[]
      >(
        `SELECT kind, key, value FROM app_runtime_state
          WHERE "projectId"=$1 AND env=$2 AND ((kind='user' AND "expiresAt" IS NULL) OR kind='file')
          ORDER BY kind, key`,
        [s.projectId, s.env],
      );
      const users: PackageUser[] = [];
      const files: { entry: PackageVisitorFile; key: string }[] = [];
      for (const row of rows) {
        const value = row.value;
        if (row.kind === 'user') {
          const { id, email, role, ...rest } = value;
          if (typeof id !== 'string' || typeof email !== 'string') continue;
          const extra: PackageUser['extra'] = {};
          for (const [name, item] of Object.entries(rest)) {
            // Only plain facts about the person; nothing that looks like a credential.
            if (/token|hash|secret|password|session|code/i.test(name)) continue;
            if (['string', 'number', 'boolean'].includes(typeof item) || item === null) {
              extra[name] =
                typeof item === 'string' ? item.slice(0, 500) : (item as number | boolean | null);
            }
          }
          users.push({ id, email, role: typeof role === 'string' ? role : '', extra });
        } else {
          const size = Number(value.size ?? 0);
          if (
            typeof value.key !== 'string' ||
            typeof value.owner !== 'string' ||
            !Number.isFinite(size) ||
            size <= 0 ||
            size > PACKAGE_LIMITS.visitorFileBytes
          ) {
            continue;
          }
          files.push({
            key: value.key,
            entry: {
              id: row.key,
              name: (typeof value.name === 'string' ? value.name : 'file').slice(0, 120) || 'file',
              type: value.type as PackageVisitorFile['type'],
              size,
              owner: value.owner,
              collection: typeof value.collection === 'string' ? value.collection : null,
              recordId: typeof value.recordId === 'string' ? value.recordId : null,
            },
          });
        }
      }
      return {
        users: users.slice(0, PACKAGE_LIMITS.accounts),
        files: files.slice(0, PACKAGE_LIMITS.visitorFiles),
      };
    });
  }

  /** Every lead (spam ones too, with their flag) and its history, a page at a time. */
  private async *leads(projectId: string): AsyncGenerator<PackageLead> {
    let after = '00000000-0000-0000-0000-000000000000';
    let seen = 0;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const contacts = await this.dataSource.getRepository(ContactEntity).find({
        where: { projectId, id: MoreThan(after) },
        order: { id: 'ASC' },
        take: PAGE,
      });
      if (contacts.length === 0) return;
      // eslint-disable-next-line no-await-in-loop
      const activities = await this.dataSource.getRepository(ContactActivityEntity).find({
        where: { contactId: In(contacts.map((contact) => contact.id)) },
        order: { createdAt: 'ASC' },
      });
      const byContact = new Map<string, ContactActivityEntity[]>();
      for (const activity of activities) {
        const list = byContact.get(activity.contactId) ?? [];
        if (list.length < 1_000) list.push(activity);
        byContact.set(activity.contactId, list);
      }
      for (const contact of contacts) {
        seen += 1;
        if (seen > PACKAGE_LIMITS.leads) {
          throw new PackageProblem(
            'This project has more leads than one file holds. Contact us to move it.',
          );
        }
        yield {
          name: contact.name,
          email: contact.email,
          phone: contact.phone,
          message: contact.message,
          fields:
            contact.fields?.slice(0, 100).map((field) => ({
              label: asText((field as { label?: unknown }).label).slice(0, 200),
              value: asText((field as { value?: unknown }).value).slice(0, 5_000),
            })) ?? null,
          formKey: contact.formKey,
          source: contact.source,
          origin: contact.origin,
          status: contact.status,
          notes: contact.notes,
          submissionCount: contact.submissionCount,
          lastSubmissionAt: iso(contact.lastSubmissionAt),
          repliedAt: iso(contact.repliedAt),
          spamAt: iso(contact.spamAt),
          reviewRequestedAt: iso(contact.reviewRequestedAt),
          createdAt: contact.createdAt.toISOString(),
          activities: (byContact.get(contact.id) ?? []).map((activity) => ({
            type: activity.type,
            actor: activity.actor,
            data: activity.data,
            createdAt: activity.createdAt.toISOString(),
          })),
        };
      }
      if (contacts.length < PAGE) return;
      after = contacts.at(-1)!.id;
    }
  }

  /** Every export and import of the account's, newest first (the dashboard's list; files kept a day). */
  async list(userId: string, projectId?: string): Promise<PackageJobDto[]> {
    const rows = await this.dataSource.getRepository(ProjectPackageEntity).find({
      where: projectId
        ? { userId, projectId, direction: 'export' }
        : { userId, direction: 'export' },
      order: { createdAt: 'DESC' },
      take: 10,
    });
    return rows.map(toPackageJobDto);
  }

  /** A one-time link to a finished export (two minutes), so the browser downloads it natively. */
  async link(userId: string, id: string): Promise<{ url: string }> {
    await this.file(userId, id, false);
    const token = newLinkToken();
    await this.redis.set(packageLinkKey(token), JSON.stringify({ userId, id }), 'EX', 120);
    return {
      url: `${this.config.get('core').APP_URL.replace(/\/+$/, '')}/api/v1/project-packages/download/${token}`,
    };
  }

  /** The link's file; the link works once. */
  async download(
    token: string,
  ): Promise<{ stream: Readable; fileName: string; bytes: number | null } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const raw = await this.redis.getdel(packageLinkKey(token));
    if (!raw) return null;
    const { userId, id } = JSON.parse(raw) as { userId: string; id: string };
    return this.file(userId, id);
  }

  /** A finished export's file. */
  async file(
    userId: string,
    id: string,
    open = true,
  ): Promise<{ stream: Readable; fileName: string; bytes: number | null }> {
    const row = await this.dataSource
      .getRepository(ProjectPackageEntity)
      .findOneBy({ id, userId, direction: 'export' });
    if (!row || row.status !== 'done' || !row.storageKey || row.expiresAt < new Date()) {
      throw new NotFoundException({
        code: 'EXPORT_EXPIRED',
        message: 'This file is no longer available. Export the project again.',
      });
    }
    return {
      stream: open
        ? await this.storage.getObjectStream(PACKAGE_BUCKET, row.storageKey)
        : Readable.from([]),
      fileName: row.fileName,
      bytes: row.bytes,
    };
  }
}
