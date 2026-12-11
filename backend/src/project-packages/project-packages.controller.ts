import type { ExportPackageResponse, PackageJobDto } from '@repo/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { ProjectOwnerGuard } from '../auth/project-owner.guard';
import { Public } from '../auth/public.decorator';
import type { ProjectEntity } from '../database/entities';
import { CompleteImportRequestDto, ExportPackageRequestDto, StartImportRequestDto } from './dto';
import { PackageExportService } from './package-export.service';
import { PackageImportService } from './package-import.service';

/**
 * SELF-HOSTED-TO-HOSTED OS6.1, OS6.2: "Export project" in the project's settings. Not while our team is signed in as
 * the owner: the file can hold the owner's customers' data.
 */
@UseGuards(ProjectOwnerGuard)
@Controller('projects/:projectId/package')
export class ProjectPackageController {
  constructor(private readonly exports: PackageExportService) {}

  @Get()
  list(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<PackageJobDto[]> {
    return this.exports.list(user.id, project.id);
  }

  @Post()
  @HttpCode(200)
  @NoImpersonation()
  start(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: ExportPackageRequestDto,
  ): Promise<ExportPackageResponse> {
    return this.exports.start(user, project, body);
  }
}

/** OS6.1: a finished export's one-time download link, and the download itself. */
@Controller('project-packages')
export class ProjectPackageDownloadController {
  constructor(private readonly exports: PackageExportService) {}

  @Post(':id/link')
  @HttpCode(200)
  @NoImpersonation()
  link(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ url: string }> {
    return this.exports.link(user.id, id);
  }

  /** The token is the only key, works once, and isn't logged. */
  @Public()
  @Get('download/:token')
  async download(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const found = await this.exports.download(token);
    if (!found) {
      throw new NotFoundException({
        code: 'LINK_EXPIRED',
        message:
          'This download link has expired. Download the file again from the project’s settings.',
      });
    }
    const ascii = found.fileName.replace(/[^\w.-]+/g, '-');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(found.fileName)}`,
    );
    if (found.bytes) res.setHeader('Content-Length', String(found.bytes));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    found.stream.on('error', () => res.destroy());
    found.stream.pipe(res);
  }
}

/** OS6.5, OS6.14: "Import a project": the file comes up in parts, then the worker reads it. */
@Controller('project-imports')
export class ProjectImportController {
  constructor(private readonly imports: PackageImportService) {}

  @Get()
  list(@CurrentUser() user: CurrentUserPayload): Promise<PackageJobDto[]> {
    return this.imports.list(user.id);
  }

  @Post()
  @HttpCode(200)
  @NoImpersonation()
  start(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: StartImportRequestDto,
  ): Promise<PackageJobDto> {
    return this.imports.start(user.id, body);
  }

  @Get(':id')
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PackageJobDto> {
    return this.imports.get(user.id, id);
  }

  @Put(':id/parts/:n')
  @NoImpersonation()
  // 50 MB parts two at a time: a fast connection sends more than the default 120 requests a minute.
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  part(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('n') n: string,
    @Req() req: Request,
    @Headers('x-content-sha256') sha256: string | undefined,
  ): Promise<PackageJobDto> {
    if (!Buffer.isBuffer(req.body)) throw new BadRequestException('Send the part’s bytes.');
    if (sha256 !== undefined && !/^[0-9a-fA-F]{64}$/.test(sha256)) {
      throw new BadRequestException('x-content-sha256 must be the part’s SHA-256, in hex.');
    }
    return this.imports.putPart(user.id, id, Number(n), req.body, sha256);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @NoImpersonation()
  complete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CompleteImportRequestDto,
  ): Promise<PackageJobDto> {
    return this.imports.complete(user.id, id, body);
  }

  @Delete(':id')
  @NoImpersonation()
  cancel(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PackageJobDto> {
    return this.imports.cancel(user.id, id);
  }
}
