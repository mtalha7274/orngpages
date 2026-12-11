import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { Throttle } from '@nestjs/throttler';
import { CurrentProject } from '../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { AssetsService } from './assets.service';
import {
  AssetDto,
  AssetListDto,
  ConfirmUploadRequestDto,
  ImportImageLinkRequestDto,
  ImportImageLinkResponseDto,
  ImportStockPhotoRequestDto,
  StockPhotoSearchQueryDto,
  StockPhotoSearchResponseDto,
  UploadUrlRequestDto,
  UploadUrlResponseDto,
} from './dto';

@UseGuards(ProjectAccessGuard)
@NeedsRight('edit')
@Controller('projects/:projectId/assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  /** B6.1.1, B6.1.4: 60/hour is also enforced at the data layer (per project); this caps abuse per IP too. */
  @Throttle({ default: { limit: 60, ttl: 60 * 60 * 1000 } })
  @Post('upload-url')
  @ZodSerializerDto(UploadUrlResponseDto)
  createUploadUrl(@CurrentProject() project: ProjectEntity, @Body() body: UploadUrlRequestDto) {
    return this.assets.createUploadUrl(project.id, body);
  }

  /** The image's bytes (raw body, `upload-body.ts`), stored by the API: R2 takes no browser form uploads. */
  @Throttle({ default: { limit: 60, ttl: 60 * 60 * 1000 } })
  @Put(':assetId/file')
  @HttpCode(204)
  receive(
    @CurrentProject() project: ProjectEntity,
    @Param('assetId', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) assetId: string,
    @Req() req: Request,
    @Headers('content-type') contentType?: string,
  ) {
    return this.assets.receiveUpload(project.id, assetId, req.body, contentType);
  }

  @Post()
  @ZodSerializerDto(AssetDto)
  confirm(@CurrentProject() project: ProjectEntity, @Body() body: ConfirmUploadRequestDto) {
    return this.assets.confirmUpload(project.id, body.assetId);
  }

  @Get()
  @ZodSerializerDto(AssetListDto)
  list(
    @CurrentProject() project: ProjectEntity,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.assets.list(project.id, cursor ?? null, limit ? Number(limit) : undefined);
  }

  @Delete(':assetId')
  @HttpCode(204)
  delete(@CurrentProject() project: ProjectEntity, @Param('assetId') assetId: string) {
    return this.assets.delete(project.id, assetId);
  }

  /** B6.4.1-2. `ProjectAccessGuard` still gates this on a valid `:projectId` even though the search itself
   * isn't project-scoped data. */
  @Get('stock-photos')
  @ZodSerializerDto(StockPhotoSearchResponseDto)
  searchStockPhotos(@Query() query: StockPhotoSearchQueryDto) {
    return this.assets.searchStockPhotos(query.query, query.orientation, query.size);
  }

  /** B6.4.3. */
  @Post('stock-photos/import')
  @ZodSerializerDto(AssetDto)
  importStockPhoto(
    @CurrentProject() project: ProjectEntity,
    @Body() body: ImportStockPhotoRequestDto,
  ) {
    return this.assets.importStockPhoto(project.id, body.stockPhotoId);
  }

  /** SITE-IMAGES-PLAN J4: "Image link" in Edit content. Same hourly cap as uploads, since a link can be a
   * download. */
  @Throttle({ default: { limit: 60, ttl: 60 * 60 * 1000 } })
  @Post('image-link')
  @ZodSerializerDto(ImportImageLinkResponseDto)
  importImageLink(
    @CurrentProject() project: ProjectEntity,
    @Body() body: ImportImageLinkRequestDto,
  ) {
    return this.assets.importImageLink(project.id, body.url, body.alt);
  }
}
