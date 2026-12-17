import { textFileKind, TEXT_FILE_MEDIA_TYPE } from '@repo/shared/agent';
import { MAX_UPLOAD_BYTES } from '@repo/shared/assets';
import {
  LOG_ATTACHMENT_AFTER_READ_DAYS,
  LOG_ATTACHMENT_UNREAD_DAYS,
  LOG_ATTACHMENT_UNSENT_MS,
  LOG_IMAGE_ATTACHMENTS_MAX,
  LOG_IMAGE_PREVIEW_PX,
  LOG_IMAGE_TYPES,
  LOG_TEXT_ATTACHMENTS_MAX,
  LOG_UNSENT_ATTACHMENTS_MAX,
  type LogAttachmentDto,
  type LogTextAttachmentInput,
  looksLikeSecret,
} from '@repo/shared/mcp';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import sharp from 'sharp';
import {
  type DataSource,
  type EntityManager,
  In,
  IsNull,
  LessThan,
  type Repository,
} from 'typeorm';
import { AssetEntity, ProjectLogAttachmentEntity } from '../database/entities';
import { StorageService } from '../storage/storage.service';

/** Where a project's message attachments are stored: with its uploads, so deleting the project removes them. */
export const logAttachmentsPrefix = (projectId: string) => `assets/${projectId}/_log/`;
const folder = (projectId: string, id: string) => `${logAttachmentsPrefix(projectId)}${id}/`;

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const DAY_MS = 24 * 60 * 60_000;

/** An attachment that can't be used, with what to tell the person (or the app). */
export class LogAttachmentError extends Error {
  constructor(
    readonly code:
      | 'BAD_TYPE'
      | 'TOO_LARGE'
      | 'TOO_MANY'
      | 'LOOKS_LIKE_SECRET'
      | 'NOT_FOUND'
      | 'EXPIRED'
      | 'NOT_AN_IMAGE'
      | 'SAVE_FAILED',
    message: string,
  ) {
    super(message);
  }
}

/** Saves bytes as one of the site's images (AssetsService.importImageBuffer), passed in so this module stays small. */
export type SiteImageImporter = (
  buffer: Buffer,
  mimeType: string,
  alt: string,
) => Promise<{ assetId: string; url: string } | null>;

/** A file's name without its extension, as an image's alt text when it's saved to the site. */
function altFromName(name: string): string {
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .replaceAll(/[-_]+/g, ' ')
    .trim()
    .slice(0, 200);
}

async function readAll(stream: AsyncIterable<unknown>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/**
 * YOUR-AI-PLAN YA1.2 to YA1.4: images and text files attached to a message for the owner's AI. Every attachment is
 * private to its message at first and goes on its own: an upload never sent after a day, a sent one 90 days after
 * sending or 30 after the AI read it (YA0.12). An image the owner wants on the site is saved to the site's images
 * (by the AI's `save_attachment_to_site` or the owner's "Add to my images"), which copies it into an ordinary project
 * image; screenshots of a problem are read and then cleaned up (YA0.5).
 */
@Injectable()
export class LogAttachmentsService {
  private readonly logger = new Logger(LogAttachmentsService.name);

  constructor(
    @InjectRepository(ProjectLogAttachmentEntity)
    private readonly attachments: Repository<ProjectLogAttachmentEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: StorageService,
  ) {}

  /** An image, uploaded before Send: the original as given, and a WebP the AI and the panel see. */
  async addImage(
    project: { id: string },
    userId: string,
    input: { buffer: Buffer; mimeType: string; name: string },
  ): Promise<LogAttachmentDto> {
    const mimeType = input.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!(LOG_IMAGE_TYPES as readonly string[]).includes(mimeType)) {
      throw new LogAttachmentError('BAD_TYPE', 'Attach a PNG, JPEG or WebP image.');
    }
    if (input.buffer.length === 0) {
      throw new LogAttachmentError('BAD_TYPE', 'That image is empty.');
    }
    if (input.buffer.length > MAX_UPLOAD_BYTES) {
      throw new LogAttachmentError('TOO_LARGE', 'This image is too large. Try one under 10 MB.');
    }
    await this.assertUnsentRoom(project.id, userId);
    let preview: Buffer;
    let width: number | null;
    let height: number | null;
    try {
      // `rotate()` applies the photo's own orientation, so a phone picture isn't shown sideways.
      const image = sharp(input.buffer, { failOn: 'error' }).rotate();
      const meta = await image.metadata();
      preview = await image
        .resize({
          width: LOG_IMAGE_PREVIEW_PX,
          height: LOG_IMAGE_PREVIEW_PX,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
      const turned = (meta.orientation ?? 1) >= 5;
      width = (turned ? meta.height : meta.width) ?? null;
      height = (turned ? meta.width : meta.height) ?? null;
    } catch {
      throw new LogAttachmentError('BAD_TYPE', "That file isn't an image we can read.");
    }
    const entity = this.attachments.create({
      projectId: project.id,
      entryId: null,
      kind: 'image',
      name: input.name.trim().slice(0, 200) || 'image',
      mimeType,
      bytes: input.buffer.length,
      width,
      height,
      chars: null,
      text: null,
      savedAssetId: null,
      expiresAt: null,
      expiredAt: null,
      createdBy: userId,
    });
    // The id first, so the files sit under it.
    const saved = await this.attachments.save(entity);
    const storageKey = `${folder(project.id, saved.id)}original.${EXTENSIONS[mimeType] ?? 'bin'}`;
    const previewKey = `${folder(project.id, saved.id)}preview.webp`;
    try {
      await this.storage.putObject('assets', storageKey, input.buffer, mimeType);
      await this.storage.putObject('assets', previewKey, preview, 'image/webp');
    } catch (error) {
      await this.attachments.delete(saved.id);
      await this.storage.deletePrefix('assets', folder(project.id, saved.id)).catch(() => {});
      throw error;
    }
    await this.attachments.update(saved.id, { storageKey, previewKey });
    return this.toDto(Object.assign(saved, { storageKey, previewKey }), new Map());
  }

  /** A text file, read in the browser and again here with the chat's rules (FA2.4). */
  async addText(
    project: { id: string },
    userId: string,
    input: LogTextAttachmentInput,
  ): Promise<LogAttachmentDto> {
    const kind = textFileKind(input.name);
    if (!kind) {
      throw new LogAttachmentError('BAD_TYPE', 'Attach a .txt, .md, .csv or .json file.');
    }
    if (input.text.includes('\u0000')) {
      throw new LogAttachmentError('BAD_TYPE', "That file isn't text we can read.");
    }
    // OpenAI's review rules (YA2.8): keys never travel through the log.
    if (looksLikeSecret(input.text)) {
      throw new LogAttachmentError(
        'LOOKS_LIKE_SECRET',
        'This file has something that looks like a key or password. Keys go on the Secrets page, not to your AI.',
      );
    }
    await this.assertUnsentRoom(project.id, userId);
    const saved = await this.attachments.save(
      this.attachments.create({
        projectId: project.id,
        entryId: null,
        kind: 'text',
        name: input.name.trim().slice(0, 200),
        mimeType: TEXT_FILE_MEDIA_TYPE[kind],
        bytes: Buffer.byteLength(input.text, 'utf8'),
        width: null,
        height: null,
        chars: input.text.length,
        text: input.text,
        storageKey: null,
        previewKey: null,
        savedAssetId: null,
        expiresAt: null,
        expiredAt: null,
        createdBy: userId,
      }),
    );
    return this.toDto(saved, new Map());
  }

  /**
   * YA1.5: the attachments a message carries, checked before it's saved: this person's own, on this project, not sent
   * yet, within the per-message limits. Answers them in the order given.
   */
  async checkSendable(
    projectId: string,
    userId: string,
    ids: readonly string[],
  ): Promise<ProjectLogAttachmentEntity[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const rows = await this.attachments.find({
      where: {
        id: In(unique),
        projectId,
        createdBy: userId,
        entryId: IsNull(),
        expiredAt: IsNull(),
      },
    });
    if (rows.length !== unique.length) {
      throw new LogAttachmentError(
        'NOT_FOUND',
        'An attached file is no longer there. Remove it and attach it again.',
      );
    }
    const images = rows.filter((row) => row.kind === 'image').length;
    if (images > LOG_IMAGE_ATTACHMENTS_MAX || rows.length - images > LOG_TEXT_ATTACHMENTS_MAX) {
      throw new LogAttachmentError(
        'TOO_MANY',
        `A message takes up to ${LOG_IMAGE_ATTACHMENTS_MAX} images and ${LOG_TEXT_ATTACHMENTS_MAX} text files.`,
      );
    }
    return unique.map((id) => rows.find((row) => row.id === id)!);
  }

  /** YA1.5: the checked attachments now go with the message (inside its transaction); they go 90 days on (YA1.3). */
  async attach(
    manager: EntityManager,
    entryId: string,
    userId: string,
    ids: readonly string[],
    now = new Date(),
  ): Promise<void> {
    if (ids.length === 0) return;
    const result = await manager
      .createQueryBuilder()
      .update(ProjectLogAttachmentEntity)
      .set({ entryId, expiresAt: new Date(now.getTime() + LOG_ATTACHMENT_UNREAD_DAYS * DAY_MS) })
      .where('id IN (:...ids)', { ids: [...new Set(ids)] })
      .andWhere('"createdBy" = :userId', { userId })
      .andWhere('"entryId" IS NULL')
      .execute();
    if ((result.affected ?? 0) !== new Set(ids).size) {
      throw new LogAttachmentError(
        'NOT_FOUND',
        'An attached file was already sent or removed. Attach it again.',
      );
    }
  }

  /** YA1.3: the AI read these messages: their attachments go 30 days from now (sooner stays sooner). */
  async messagesRead(entryIds: readonly string[], now = new Date()): Promise<void> {
    if (entryIds.length === 0) return;
    await this.attachments
      .createQueryBuilder()
      .update(ProjectLogAttachmentEntity)
      .set({
        expiresAt: () =>
          `LEAST(COALESCE("expiresAt", 'infinity'::timestamptz), :readExpiry::timestamptz)`,
      })
      .setParameter(
        'readExpiry',
        new Date(now.getTime() + LOG_ATTACHMENT_AFTER_READ_DAYS * DAY_MS).toISOString(),
      )
      .where('"entryId" IN (:...entryIds)', { entryIds: [...entryIds] })
      .andWhere('"expiredAt" IS NULL')
      .execute();
  }

  /** The attachments of these messages, as the dashboard shows them. */
  async forEntries(entryIds: readonly string[]): Promise<LogAttachmentDto[]> {
    if (entryIds.length === 0) return [];
    const rows = await this.attachments.find({
      where: { entryId: In([...entryIds]) },
      order: { id: 'ASC' },
    });
    return this.toDtos(rows);
  }

  /** The person's uploads waiting in their composer on this project (a draft kept across reloads). */
  async unsent(projectId: string, userId: string): Promise<LogAttachmentDto[]> {
    const rows = await this.attachments.find({
      where: { projectId, createdBy: userId, entryId: IsNull(), expiredAt: IsNull() },
      order: { id: 'ASC' },
    });
    return this.toDtos(rows);
  }

  async find(projectId: string, id: string): Promise<ProjectLogAttachmentEntity | null> {
    return this.attachments.findOne({ where: { id, projectId } });
  }

  /** An image's bytes: the preview (what the AI and the panel see) or the original. */
  async imageBytes(
    attachment: ProjectLogAttachmentEntity,
    which: 'preview' | 'original',
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    if (attachment.kind !== 'image') {
      throw new LogAttachmentError('NOT_AN_IMAGE', 'That attachment is a text file.');
    }
    const key = which === 'preview' ? attachment.previewKey : attachment.storageKey;
    if (attachment.expiredAt || !key) {
      throw new LogAttachmentError('EXPIRED', `${attachment.name} expired and was deleted.`);
    }
    const buffer = await readAll(await this.storage.getObjectStream('assets', key));
    return { buffer, mimeType: which === 'preview' ? 'image/webp' : attachment.mimeType };
  }

  /**
   * YA1.4: an image saved to the site's images (YA0.5). Idempotent: once saved, the same image answers while it still
   * exists. The project image is independent of the attachment, which still expires on its own schedule.
   */
  async saveToSite(
    projectId: string,
    id: string,
    importer: SiteImageImporter,
  ): Promise<{ assetId: string; url: string }> {
    const attachment = await this.find(projectId, id);
    if (!attachment || !attachment.entryId) {
      throw new LogAttachmentError('NOT_FOUND', 'No such attachment on this project.');
    }
    if (attachment.kind !== 'image') {
      throw new LogAttachmentError('NOT_AN_IMAGE', 'Only images can be saved to the site.');
    }
    const existing = await this.savedImage(attachment);
    if (existing) return existing;
    const { buffer, mimeType } = await this.imageBytes(attachment, 'original');
    const imported = await importer(buffer, mimeType, altFromName(attachment.name));
    if (!imported) {
      throw new LogAttachmentError(
        'SAVE_FAILED',
        `${attachment.name} couldn't be saved as an image.`,
      );
    }
    await this.attachments.update(attachment.id, { savedAssetId: imported.assetId });
    return imported;
  }

  /**
   * YA1.6, YA3.5: deletes attachments with their files: a removed draft, a withdrawn message's, or one the owner removed
   * from a read message. Saved site images stay (they are the site's now).
   */
  async remove(rows: readonly ProjectLogAttachmentEntity[]): Promise<void> {
    if (rows.length === 0) return;
    await this.dropFiles(rows);
    await this.attachments.delete({ id: In(rows.map((row) => row.id)) });
  }

  /** A draft upload the person removed from the composer: only their own, never one already sent. */
  async removeUnsent(projectId: string, userId: string, id: string): Promise<boolean> {
    const row = await this.attachments.findOne({
      where: { id, projectId, createdBy: userId, entryId: IsNull() },
    });
    if (!row) return false;
    await this.remove([row]);
    return true;
  }

  /** YA3.5: the owner removed a file from a sent message: its file goes now, the message keeps its name. */
  async expireNow(projectId: string, id: string): Promise<boolean> {
    const row = await this.attachments.findOne({ where: { id, projectId } });
    if (!row || !row.entryId) return false;
    await this.expire([row]);
    return true;
  }

  async ofEntry(entryId: string): Promise<ProjectLogAttachmentEntity[]> {
    return this.attachments.find({ where: { entryId } });
  }

  /**
   * YA1.3: the cleanup (every hour, on the worker): uploads never sent after a day are deleted; sent attachments past
   * their expiry lose their files and text, and keep their row for the message's name. Answers how many of each.
   */
  async cleanup(now = new Date()): Promise<{ unsent: number; expired: number }> {
    const unsent = await this.attachments.find({
      where: {
        entryId: IsNull(),
        createdAt: LessThan(new Date(now.getTime() - LOG_ATTACHMENT_UNSENT_MS)),
      },
      take: 500,
    });
    await this.remove(unsent);
    const due = await this.attachments.find({
      where: { expiredAt: IsNull(), expiresAt: LessThan(now) },
      take: 500,
    });
    await this.expire(due, now);
    return { unsent: unsent.length, expired: due.length };
  }

  /** MF0.11 (YA1.8): a moved project's messages go (cascade with their entries); the files and drafts go here. */
  async forgetProject(projectId: string): Promise<void> {
    await this.attachments.delete({ projectId });
    await this.storage.deletePrefix('assets', logAttachmentsPrefix(projectId)).catch((error) => {
      this.logger.warn(`log_attachments.forget_failed project=${projectId} ${String(error)}`);
    });
  }

  private async expire(rows: readonly ProjectLogAttachmentEntity[], now = new Date()) {
    if (rows.length === 0) return;
    await this.dropFiles(rows);
    await this.attachments.update(
      { id: In(rows.map((row) => row.id)) },
      { storageKey: null, previewKey: null, text: null, expiredAt: now },
    );
  }

  private async dropFiles(rows: readonly ProjectLogAttachmentEntity[]): Promise<void> {
    await Promise.all(
      rows
        .filter((row) => row.kind === 'image' && (row.storageKey || row.previewKey))
        .map((row) =>
          this.storage.deletePrefix('assets', folder(row.projectId, row.id)).catch((error) => {
            this.logger.warn(`log_attachments.delete_failed id=${row.id} ${String(error)}`);
          }),
        ),
    );
  }

  private async assertUnsentRoom(projectId: string, userId: string): Promise<void> {
    const waiting = await this.attachments.count({
      where: { projectId, createdBy: userId, entryId: IsNull() },
    });
    if (waiting >= LOG_UNSENT_ATTACHMENTS_MAX) {
      throw new LogAttachmentError(
        'TOO_MANY',
        'You have many files waiting to be sent. Send or remove some first.',
      );
    }
  }

  private async savedImage(
    attachment: ProjectLogAttachmentEntity,
  ): Promise<{ assetId: string; url: string } | null> {
    if (!attachment.savedAssetId) return null;
    const asset = await this.dataSource.getRepository(AssetEntity).findOne({
      where: { id: attachment.savedAssetId, projectId: attachment.projectId, status: 'READY' },
      select: { id: true, url: true },
    });
    return asset ? { assetId: asset.id, url: asset.url } : null;
  }

  private async toDtos(rows: readonly ProjectLogAttachmentEntity[]): Promise<LogAttachmentDto[]> {
    const savedIds = rows.flatMap((row) => (row.savedAssetId ? [row.savedAssetId] : []));
    const assets =
      savedIds.length > 0
        ? await this.dataSource.getRepository(AssetEntity).find({
            where: { id: In(savedIds), status: 'READY' },
            select: { id: true, url: true },
          })
        : [];
    const urls = new Map(assets.map((asset) => [asset.id, asset.url]));
    return rows.map((row) => this.toDto(row, urls));
  }

  private toDto(
    row: ProjectLogAttachmentEntity,
    savedUrls: ReadonlyMap<string, string>,
  ): LogAttachmentDto {
    const savedUrl = row.savedAssetId ? savedUrls.get(row.savedAssetId) : undefined;
    return {
      id: row.id,
      entryId: row.entryId,
      kind: row.kind,
      name: row.name,
      mimeType: row.mimeType,
      bytes: row.bytes,
      width: row.width,
      height: row.height,
      chars: row.chars,
      savedToSite:
        row.savedAssetId && savedUrl ? { assetId: row.savedAssetId, url: savedUrl } : null,
      expired: row.expiredAt !== null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
    };
  }
}
