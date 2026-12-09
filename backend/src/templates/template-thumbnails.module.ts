import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CodeModule } from '../code/code.module';
import { SiteTemplateEntity } from '../database/entities';
import { TemplateThumbnailsService } from './template-thumbnails.service';

/** The template thumbnail worker job's dependencies only (the worker doesn't load the rest of the templates module). */
@Module({
  imports: [TypeOrmModule.forFeature([SiteTemplateEntity]), CodeModule],
  providers: [TemplateThumbnailsService],
  exports: [TemplateThumbnailsService],
})
export class TemplateThumbnailsModule {}
