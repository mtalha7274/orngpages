import { AppDbModule } from '../apps/app-db.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetsModule } from '../assets/assets.module';
import { CodeModule } from '../code/code.module';
import { ProjectEntity, ProjectIntegrationEntity } from '../database/entities';
import { PreviewHostService } from './preview-host.service';

/** PREVIEW-PLAN V1: the builder's real-URL preview, served by the API process for `<label>--preview.ROOT_DOMAIN`. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, ProjectIntegrationEntity]),
    CodeModule,
    AssetsModule,
    AppDbModule,
  ],
  providers: [PreviewHostService],
  exports: [PreviewHostService],
})
export class PreviewModule {}
