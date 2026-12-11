import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { AppFile } from '@repo/shared/app';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import type { ProjectEntity } from '../../database/entities';
import { StorageService } from '../../storage/storage.service';
import { AppDbService } from '../app-db.service';
import { stateDelete, stateGet } from './runtime-state';

interface StoredFile {
  name: string;
  type: string;
  key: string;
  owner: string;
  size?: number;
  collection?: string;
  recordId?: string;
}

function parseEnv(env: unknown): 'live' | 'preview' {
  const parsed = z.enum(['live', 'preview']).safeParse(env ?? 'live');
  if (!parsed.success) throw new BadRequestException('env must be live or preview');
  return parsed.data;
}

/** When a file was uploaded: its id is a UUIDv7, whose first 48 bits are the time in milliseconds. */
function uploadedAt(id: string): string {
  return new Date(Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16)).toISOString();
}

/** CAPABILITIES-PLAN CB10: Cloud → Files, the uploads visitors made on the project's app (preview or live). */
@NeedsRight('customers')
@Controller('projects/:projectId/app/files')
@UseGuards(ProjectAccessGuard)
export class RuntimeFilesController {
  constructor(
    private readonly db: AppDbService,
    private readonly storage: StorageService,
  ) {}

  @Get() async list(
    @CurrentProject() project: ProjectEntity,
    @Query('env') env?: string,
  ): Promise<AppFile[]> {
    return this.db.withDataScope(project.id, parseEnv(env), async (s) => {
      const rows = await s.manager.query<{ id: string; value: StoredFile; email: string | null }[]>(
        `SELECT f.key AS id, f.value, u.value->>'email' AS email
         FROM app_runtime_state f
         LEFT JOIN app_runtime_state u
           ON u."projectId"=f."projectId" AND u.env=f.env AND u.kind='user' AND u.value->>'id'=f.value->>'owner'
         WHERE f."projectId"=$1 AND f.env=$2 AND f.kind='file'
         ORDER BY f.key DESC LIMIT 200`,
        [s.projectId, s.env],
      );
      return rows.map(({ id, value, email }) => ({
        id,
        name: value.name,
        type: value.type,
        size: value.size ?? null,
        collection: value.collection ?? null,
        recordId: value.recordId ?? null,
        uploadedBy: email,
        createdAt: uploadedAt(id),
      }));
    });
  }

  @Get(':fileId') async download(
    @CurrentProject() project: ProjectEntity,
    @Param('fileId', ParseUUIDPipe) id: string,
    @Query('env') env: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.db.withDataScope(project.id, parseEnv(env), (s) =>
      stateGet<StoredFile>(s, 'file', id),
    );
    if (!file) throw new NotFoundException('File not found');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Encoded for any name: macOS screenshot names have a narrow no-break space, which a raw header refuses.
    res.attachment(file.name);
    res.type(file.type);
    (await this.storage.getObjectStream('sites', file.key)).pipe(res);
  }

  /** The owner removes an upload; a page that showed it shows a gap. */
  @Delete(':fileId')
  @HttpCode(204)
  async remove(
    @CurrentProject() project: ProjectEntity,
    @Param('fileId', ParseUUIDPipe) id: string,
    @Query('env') env?: string,
  ): Promise<void> {
    const key = await this.db.withDataScope(project.id, parseEnv(env), async (s) => {
      const file = await stateGet<StoredFile>(s, 'file', id);
      if (!file) throw new NotFoundException('File not found');
      await stateDelete(s, 'file', id);
      return file.key;
    });
    await this.storage.deleteObject('sites', key);
  }
}
