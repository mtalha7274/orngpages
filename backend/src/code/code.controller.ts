import type {
  CodeFileContentDto,
  CodeLocksDto,
  CodePreviewDto,
  CodeTreeDto,
  CodeVersionDto,
  CodeVersionFilesDto,
  ContentEditResponse,
  RedoManyResponse,
  RevertManyResponse,
  SaveCodeFilesResponse,
} from '@repo/shared';
import {
  ContentEditRequestSchema,
  PLAN_REQUIRED,
  RevertManyRequestSchema,
  SaveCodeFilesRequestSchema,
  SetCodeLocksRequestSchema,
} from '@repo/shared';
import { backendModeOf, isBackendPlatformPath, SUPABASE_CLIENT_PATH } from '@repo/shared/backend';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AdminAuditService } from '../admin/admin-audit.service';
import { AppDbService } from '../apps/app-db.service';
import { EntitlementService } from '../plans/entitlement.service';
import { TooManyRequestsException } from '../common/exceptions/too-many-requests.exception';
import { CodeSaveLimiter } from './code-save-limiter';
import { contentHash, etagMatches, treeEtag } from './code-tree-view';
import { CodeTreeService } from './code-tree.service';
import { CodeViewEnabledGuard } from './code-view-enabled.guard';
import { LockPathError, LockPlanRequiredError } from './code-locks';
import {
  accessChange,
  accessConfirmation,
  APP_AUTH_FILE,
  APP_SCHEMA_FILE,
  ownerWording,
  secretWarnings,
} from './owner-save-checks';
import { createZodDto } from 'nestjs-zod';
import { CurrentProject } from '../auth/current-project.decorator';
import { previewUrlFor } from '../preview/preview-token';
import { AppConfigService } from '../config/app-config.service';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import { Public } from '../auth/public.decorator';
import type { CodeVersionEntity, ProjectEntity } from '../database/entities';
import { SiteBuildService } from './build/site-build.service';
import { sitePlaceholders } from './placeholders';
import { applyEdit, CodeStoreService, type EditResult, type FileEdit } from './code-store.service';
import { applyContentOps } from './content-edits';
import { formatCode } from './convert/format';
import { SiteEditError } from './tools/site-edits';

class SaveCodeFilesRequestDto extends createZodDto(SaveCodeFilesRequestSchema) {}
class SetCodeLocksRequestDto extends createZodDto(SetCodeLocksRequestSchema) {}
class RevertManyRequestDto extends createZodDto(RevertManyRequestSchema) {}

/** CE1.15: what an owner without a plan gets from saving or locking. */
const planRequired = (message: string) => new ForbiddenException({ code: PLAN_REQUIRED, message });
class ContentEditRequestDto extends createZodDto(ContentEditRequestSchema) {}

function toVersionDto(version: CodeVersionEntity): CodeVersionDto {
  return {
    id: version.id,
    source: version.source,
    summary: version.summary,
    paths: version.files.map((change) => change.path),
    createdAt: version.createdAt.toISOString(),
    revertedAt: version.revertedAt?.toISOString() ?? null,
    // MCP-SERVER-PLAN 4.7: "Edited via Claude Code"; absent for every other change.
    ...(version.externalClient ? { externalClient: version.externalClient } : {}),
  };
}

const fileName = (path: string) => path.split('/').pop();

function throwIfFailed(result: EditResult): void {
  if (result.ok) {
    return;
  }
  const body = {
    code: result.code === 'CONFLICT' ? 'REVERT_CONFLICT' : result.code,
    message: result.message,
  };
  if (result.code === 'CONFLICT') {
    throw new ConflictException(body);
  }
  throw new UnprocessableEntityException({ ...body, details: { diagnostics: result.diagnostics } });
}

/** CODE-SITE-PLAN C2.4 / C6 / C8: the site's code, its preview build, owner edits and version history. */
@UseGuards(ProjectAccessGuard)
@NeedsRight('code')
@Controller('projects/:projectId/code')
export class CodeController {
  constructor(
    private readonly store: CodeStoreService,
    private readonly builder: SiteBuildService,
    private readonly config: AppConfigService,
    private readonly entitlements: EntitlementService,
    private readonly audit: AdminAuditService,
    private readonly limiter: CodeSaveLimiter,
    private readonly appDb: AppDbService,
    private readonly trees: CodeTreeService,
  ) {}

  /** CE1.15: editing (saving, file operations, locking) needs a plan; viewing doesn't. */
  private async canEdit(project: ProjectEntity): Promise<boolean> {
    return (await this.entitlements.currentPlan(project.userId)) !== null;
  }

  /** CE1.20: our team, signed in as the owner, leaves an audit row for reading, saving and locking code. Reads are
   * recorded once per session and project every 10 minutes (the editor refetches the tree after every change). */
  private async auditImpersonated(
    user: CurrentUserPayload,
    project: ProjectEntity,
    action: 'code.read' | 'code.save' | 'code.locks' | 'code.revert' | 'code.redo' | 'code.restore',
    after: Record<string, unknown> = {},
  ): Promise<void> {
    if (!user.impersonationId) return;
    if (
      action === 'code.read' &&
      !(await this.limiter.firstIn(`${user.impersonationId}:${project.id}`, 600))
    ) {
      return;
    }
    await this.audit.record({
      action,
      targetType: 'project',
      targetId: project.id,
      after: { impersonationId: user.impersonationId, ...after },
    });
  }

  /** CE1.4 / CE1.21: what the download holds, with hashes instead of contents. A refetch that sends the last
   * `ETag` back as `If-None-Match` gets a 304 when nothing changed. */
  @Get()
  @UseGuards(CodeViewEnabledGuard)
  async tree(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    // A project without code gets it first, so the version sent back is the one the files come from.
    await this.store.ensureCode(project.id);
    const head = await this.store.head(project.id);
    const view = await this.trees.view(project.id, head.versionId);
    const lockedPaths = project.codeLockedPaths ?? [];
    const canEdit = await this.canEdit(project);
    await this.auditImpersonated(user, project, 'code.read');
    const etag = treeEtag(view, { contentVersion: head.contentVersion, lockedPaths, canEdit });
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    // Sent here, not by Nest: Express's own check skips the 304 when the browser adds `Cache-Control: no-cache`.
    if (etagMatches(ifNoneMatch, etag)) {
      res.status(304).end();
      return;
    }
    const body: CodeTreeDto = { ...head, files: view.entries, lockedPaths, canEdit, etag };
    res.json(body);
  }

  /** CE1.21: one file's content from the tree. With the hash it was asked for, the browser keeps it for good. */
  @Get('file')
  @UseGuards(CodeViewEnabledGuard)
  async file(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Query('path') path: string | undefined,
    @Query('hash') hash: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CodeFileContentDto> {
    await this.store.ensureCode(project.id);
    const head = await this.store.head(project.id);
    const view = await this.trees.view(project.id, head.versionId);
    const content = path ? view.contents.get(path) : undefined;
    if (path === undefined || content === undefined) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'That file is not there.' });
    }
    await this.auditImpersonated(user, project, 'code.read');
    const current = contentHash(content);
    res.setHeader(
      'Cache-Control',
      hash === current ? 'private, max-age=31536000, immutable' : 'private, no-cache',
    );
    return { path, hash: current, content };
  }

  /** CE1.13: the files and folders the AI may read but not change. Locking needs a plan; unlocking always works. */
  @Put('locks')
  @UseGuards(CodeViewEnabledGuard)
  async setLocks(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: SetCodeLocksRequestDto,
  ): Promise<CodeLocksDto> {
    try {
      const paths = await this.store.setLocks(project.id, body.paths, await this.canEdit(project));
      await this.auditImpersonated(user, project, 'code.locks', {
        before: project.codeLockedPaths ?? [],
        paths,
      });
      return { paths };
    } catch (error) {
      if (error instanceof LockPlanRequiredError) {
        throw planRequired('Locking files from the AI comes with a plan. Unlocking always works.');
      }
      if (error instanceof LockPathError) {
        throw new UnprocessableEntityException({ code: 'INVALID_LOCK', message: error.message });
      }
      throw error;
    }
  }

  /** The latest build for the preview iframe. A broken head can't exist (every edit builds first). */
  @Get('preview')
  @NeedsRight('view')
  async preview(@CurrentProject() project: ProjectEntity): Promise<CodePreviewDto> {
    const build = await this.store.buildCurrent(project.id);
    const head = await this.store.head(project.id);
    const vendor = await this.builder.vendor();
    if (!build.manifest) {
      throw new UnprocessableEntityException({
        code: 'BUILD_FAILED',
        message: 'The site could not be built.',
        details: { diagnostics: build.diagnostics },
      });
    }
    return {
      versionId: head.versionId ?? '',
      contentVersion: head.contentVersion,
      js: build.js,
      css: build.css,
      fontsUrl: build.fontsUrl,
      manifest: build.manifest,
      vendorUrl: `/code-runtime/vendor.${vendor.browserHash}.js`,
      placeholders: sitePlaceholders(await this.store.readFiles(project.id)),
      ...previewFields(this.config, project),
    };
  }

  /** C8.2: the owner's code editor saves through the same build gate as the AI. */
  @Put('files')
  @UseGuards(CodeViewEnabledGuard)
  async save(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: SaveCodeFilesRequestDto,
  ): Promise<SaveCodeFilesResponse> {
    const edits: FileEdit[] = body.files.map((file) =>
      'from' in file
        ? { kind: 'rename', from: file.from, to: file.to }
        : file.content === null
          ? { kind: 'delete', path: file.path }
          : { kind: 'write', path: file.path, content: file.content },
    );
    if (!(await this.canEdit(project))) {
      throw planRequired('Editing code comes with a plan.');
    }
    // CE1.16: per project, and across all of the account's projects (the owner's, also when our team saves).
    const refusal = await this.limiter.saveRefusal(project.id, project.userId);
    if (refusal) {
      throw new TooManyRequestsException({
        code: 'RATE_LIMITED',
        message:
          refusal === 'account'
            ? 'That was a lot of saves across your projects in a minute. Wait a moment, then save again.'
            : 'That was a lot of saves in a minute. Wait a moment, then save again.',
      });
    }
    // CE1.18: a change to who can see data is shown to the owner first.
    if (body.confirmed !== true) {
      const confirm = await this.accessCheck(project.id, edits);
      if (confirm) {
        return { ok: false, diagnostics: [], confirm };
      }
    }
    const renamed = edits.filter((edit) => edit.kind === 'rename');
    const result = await this.store.applyEdits(project.id, project.userId, edits, {
      source: 'OWNER',
      userId: user.id,
      summary:
        body.summary ??
        (renamed.length > 0
          ? `Moved ${renamed.map((edit) => fileName(edit.from)).join(', ')}`
          : `Edited ${edits.map((edit) => (edit.kind === 'rename' ? '' : fileName(edit.path))).join(', ')}`),
      baseVersionId: body.baseVersionId,
    });
    if (result.ok) {
      // O30: a site the owner wrote themselves (sections, not starter tweaks) is a finished first build, so the AI
      // edits it instead of offering to build the site from scratch.
      if (
        !project.firstBuildCompletedAt &&
        edits.some((edit) => edit.kind === 'write' && edit.path.startsWith('src/sections/'))
      ) {
        await this.store.markFirstBuildDone(project.id);
      }
      await this.auditImpersonated(user, project, 'code.save', {
        versionId: result.versionId,
        paths: result.paths,
      });
      // CE1.19: keys pasted into code are saved, but the owner is told.
      const warnings = secretWarnings(
        new Map(
          edits.flatMap((edit) => (edit.kind === 'write' ? [[edit.path, edit.content]] : [])),
        ),
      );
      return {
        ok: true,
        versionId: result.versionId,
        contentVersion: result.contentVersion,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }
    if (result.code === 'BUILD_FAILED' || result.code === 'EDIT_FAILED') {
      return {
        ok: false,
        diagnostics: ownerWording(
          result.diagnostics.length > 0
            ? result.diagnostics
            : [{ file: null, line: null, column: null, message: result.message }],
        ),
      };
    }
    throwIfFailed(result);
    return { ok: false, diagnostics: [] };
  }

  /** CE1.18: the confirmation a save to app/schema.json or app/auth.json needs, or null. Records are counted on the
   * app role for collections that disappear. */
  private async accessCheck(projectId: string, edits: FileEdit[]) {
    const appFiles = new Set([APP_SCHEMA_FILE, APP_AUTH_FILE]);
    const touches = edits.some((edit) =>
      (edit.kind === 'rename' ? [edit.from, edit.to] : [edit.path]).some((path) =>
        appFiles.has(path),
      ),
    );
    if (!touches) return null;
    const before = await this.store.readFiles(projectId);
    const after = new Map(before);
    try {
      for (const edit of edits) applyEdit(after, edit);
    } catch {
      return null; // The save itself reports what's wrong.
    }
    const change = accessChange(before, after);
    if (!change) return null;
    const names = change.removedCollections.map((collection) => collection.name);
    const counts =
      names.length === 0
        ? new Map<string, number>()
        : await this.appDb
            .withDataScope(projectId, 'live', async (scope) => {
              const rows = (await scope.manager.query(
                `SELECT collection, count(*)::int AS n FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL AND collection = ANY($3) GROUP BY collection`,
                [scope.projectId, scope.env, names],
              )) as { collection: string; n: number }[];
              return new Map(rows.map((row) => [row.collection, row.n]));
            })
            .catch(() => new Map<string, number>());
    return accessConfirmation(change, counts);
  }

  /** The owner's Content panel: change a text, link, image or section style without the AI. Applied to the
   * latest code on the server and saved through the same build gate, as one Undo-able owner version. */
  @Post('content-edit')
  @NeedsRight('edit')
  async contentEdit(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: ContentEditRequestDto,
  ): Promise<ContentEditResponse> {
    const files = await this.store.readFiles(project.id);
    let changed: Map<string, string>;
    try {
      changed = applyContentOps(files, body.sectionId, body.ops);
    } catch (error) {
      if (error instanceof SiteEditError) {
        return { ok: false, message: error.message };
      }
      throw error;
    }
    const result = await this.store.applyEdits(
      project.id,
      project.userId,
      await Promise.all(
        [...changed].map(async ([path, content]) => ({
          kind: 'write' as const,
          path,
          content: await formatCode(content, path),
        })),
      ),
      // The head these files were read at: if the AI changes the same file meanwhile, that's a conflict.
      {
        source: 'OWNER',
        userId: user.id,
        summary: body.summary,
        baseVersionId: project.codeVersionId,
      },
    );
    if (result.ok) {
      return { ok: true, versionId: result.versionId, contentVersion: result.contentVersion };
    }
    if (result.code === 'NOTHING_CHANGED') {
      // EDIT-MODE-FLICKER fix 3: the code already says this (an earlier save landed). That's a success, not an error.
      const head = await this.store.head(project.id);
      return { ok: true, versionId: head.versionId ?? '', contentVersion: head.contentVersion };
    }
    if (result.code === 'BUILD_FAILED' || result.code === 'EDIT_FAILED') {
      return { ok: false, message: "That change would break the page, so it wasn't saved." };
    }
    throwIfFailed(result);
    return { ok: false, message: 'Something went wrong. Please try again.' };
  }

  @Get('versions')
  @UseGuards(CodeViewEnabledGuard)
  async versions(@CurrentProject() project: ProjectEntity): Promise<{ items: CodeVersionDto[] }> {
    const rows = await this.store.listVersions(project.id);
    return { items: rows.map(toVersionDto) };
  }

  @Get('versions/:versionId/files')
  @UseGuards(CodeViewEnabledGuard)
  /** The files as they were at a version (CE1.14's diffs); `?path=` for just one (CE1.21). */
  async versionFiles(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('versionId') versionId: string,
    @Query('path') path: string | undefined,
  ): Promise<CodeVersionFilesDto> {
    const version = await this.store.getVersion(project.id, versionId);
    if (!version) {
      throw new NotFoundException();
    }
    const files = await this.store.filesAt(project.id, versionId);
    await this.auditImpersonated(user, project, 'code.read');
    const picked =
      path === undefined ? [...files] : files.has(path) ? [[path, files.get(path)!] as const] : [];
    return {
      versionId,
      contentVersion: version.contentVersion,
      files: picked.map(([filePath, content]) => ({ path: filePath, content })),
    };
  }

  @Post('versions/:versionId/revert')
  async revert(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('versionId') versionId: string,
  ): Promise<{ ok: true; contentVersion: number }> {
    const result = await this.store.revert(project.id, project.userId, versionId);
    throwIfFailed(result);
    await this.auditImpersonated(user, project, 'code.revert', { versionId });
    return { ok: true, contentVersion: result.ok ? result.contentVersion : 0 };
  }

  /**
   * MCP-FIRST-PLAN MF11.8: a card's Undo (the changes log): its saved changes, newest first, stopping at the first that
   * can't be undone. Open to every plan, like a single Undo.
   */
  @Post('versions/revert-many')
  @HttpCode(200)
  async revertMany(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: RevertManyRequestDto,
  ): Promise<RevertManyResponse> {
    const result = await this.store.revertMany(project.id, project.userId, body.versionIds);
    await this.auditImpersonated(user, project, 'code.revert', { versionIds: result.undone });
    return result;
  }

  /** MF11.8: a card's Redo: its undone changes back, oldest first, stopping at the first that can't be. */
  @Post('versions/redo-many')
  @HttpCode(200)
  async redoMany(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: RevertManyRequestDto,
  ): Promise<RedoManyResponse> {
    const result = await this.store.redoMany(project.id, project.userId, body.versionIds);
    await this.auditImpersonated(user, project, 'code.redo', { versionIds: result.redone });
    return result;
  }

  @Post('versions/:versionId/redo')
  async redo(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('versionId') versionId: string,
  ): Promise<{ ok: true; contentVersion: number }> {
    const result = await this.store.redo(project.id, project.userId, versionId);
    throwIfFailed(result);
    await this.auditImpersonated(user, project, 'code.redo', { versionId });
    return { ok: true, contentVersion: result.ok ? result.contentVersion : 0 };
  }

  /** "Restore this version" from the history panel: the whole tree goes back to how it was then. */
  @Post('versions/:versionId/restore')
  @UseGuards(CodeViewEnabledGuard)
  async restore(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('versionId') versionId: string,
  ): Promise<{ ok: true; contentVersion: number }> {
    const version = await this.store.getVersion(project.id, versionId);
    if (!version) {
      throw new NotFoundException();
    }
    const target = await this.store.filesAt(project.id, versionId);
    const current = await this.store.readFiles(project.id);
    // EXTERNAL-BACKEND-PLAN EB3.5: the database stays as it is, so the files that follow it do too, whichever backend
    // the older version had.
    const stays = (path: string) =>
      isBackendPlatformPath(path) &&
      (backendModeOf(current) === 'supabase' || path !== SUPABASE_CLIENT_PATH);
    const edits = [
      ...[...target]
        .filter(([path]) => !stays(path))
        .map(([path, content]) => ({ kind: 'write' as const, path, content })),
      ...[...current.keys()]
        .filter((path) => !target.has(path) && !stays(path))
        .map((path) => ({ kind: 'delete' as const, path })),
    ];
    const result = await this.store.applyEdits(project.id, project.userId, edits, {
      source: 'REVERT',
      userId: user.id,
      summary: `Restored the version from ${version.createdAt.toISOString().slice(0, 16).replace('T', ' ')}`,
    });
    throwIfFailed(result);
    await this.auditImpersonated(user, project, 'code.restore', {
      versionId,
      newVersionId: result.ok ? result.versionId : null,
    });
    return { ok: true, contentVersion: result.ok ? result.contentVersion : 0 };
  }
}

/** The pinned site runtime for preview iframes. Content-addressed, so it's cached forever. */
@Controller('code-runtime')
export class CodeRuntimeController {
  constructor(private readonly builder: SiteBuildService) {}

  @Public()
  @Get('vendor.:hash.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  async vendor(@Param('hash') hash: string): Promise<string> {
    const vendor = await this.builder.vendor();
    if (hash !== vendor.browserHash) {
      throw new NotFoundException();
    }
    return vendor.browser;
  }
}

/** PREVIEW-PLAN V2.2: the draft's real address for the builder's mini browser. */
function previewFields(config: AppConfigService, project: { id: string; previewEpoch: number }) {
  const { url, expiresAt } = previewUrlFor(config, project);
  return { previewUrl: url, previewExpiresAt: expiresAt.toISOString() };
}
