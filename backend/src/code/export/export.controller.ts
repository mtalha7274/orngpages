import type { CodeExportInfoDto, CodeExportLinkDto } from '@repo/shared';
import {
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { Public } from '../../auth/public.decorator';
import type { ProjectEntity } from '../../database/entities';
import { CodeViewEnabledGuard } from '../code-view-enabled.guard';
import { CodeExportService } from './code-export.service';

/** CODE-EXPORT-PLAN CE3: what the download holds, and a one-time link to it. Every plan, Free included (CE0.4). */
@UseGuards(CodeViewEnabledGuard, ProjectAccessGuard)
@NeedsRight('code')
@Controller('projects/:projectId/code/export')
export class CodeExportController {
  constructor(private readonly exports: CodeExportService) {}

  @Get()
  info(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<CodeExportInfoDto> {
    return this.exports.info(project, user);
  }

  @Post('link')
  @HttpCode(200)
  link(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<CodeExportLinkDto> {
    return this.exports.link(project, user);
  }
}

/** CE3.3: the browser downloads the zip natively from here. The token is the only key, works once, and isn't logged. */
@UseGuards(CodeViewEnabledGuard)
@Controller('code-export')
export class CodeExportDownloadController {
  constructor(private readonly exports: CodeExportService) {}

  @Public()
  @Get(':token')
  async download(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const found = await this.exports.download(token);
    if (!found) {
      throw new NotFoundException({
        code: 'LINK_EXPIRED',
        message: 'This download link has expired. Start the download again from the Code view.',
      });
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${found.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    found.stream.on('error', () => res.destroy());
    found.stream.pipe(res);
  }
}
