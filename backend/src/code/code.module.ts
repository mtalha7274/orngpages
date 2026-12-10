import { SeoRedirectsModule } from '../seo/seo-redirects.module';
import { CodeSavedHooks } from './code-saved-hooks';
import { SlugFollower } from './slug-follower';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetsModule } from '../assets/assets.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditModule } from '../admin/admin-audit.module';
import { AppDbModule } from '../apps/app-db.module';
import { CodeSaveLimiter } from './code-save-limiter';
import {
  CodeVersionEntity,
  PageSectionEntity,
  ProjectEntity,
  ProjectFileEntity,
} from '../database/entities';
import { SiteScreenshotService } from './build/site-screenshots';
import { SiteBuildService } from './build/site-build.service';
import { CodeController, CodeRuntimeController } from './code.controller';
import { CodeStoreService } from './code-store.service';
import { CodeTreeService } from './code-tree.service';
import { CodeExportService } from './export/code-export.service';
import { CodeExportController, CodeExportDownloadController } from './export/export.controller';

/** CODE-SITE-PLAN: every site is React code. Imported by the api (controllers) and the worker (The AI's tools,
 * publishing). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectEntity,
      ProjectFileEntity,
      CodeVersionEntity,
      PageSectionEntity,
    ]),
    AuthModule,
    AssetsModule,
    SeoRedirectsModule,
    // CODE-EXPORT-PLAN CE1.18, CE1.20: record counts for owner saves, audit rows for our team's reads and saves.
    AppDbModule,
    AdminAuditModule,
  ],
  // CODE-EXPORT-PLAN CE3: the download (info, one-time link, the public link itself).
  controllers: [
    CodeController,
    CodeRuntimeController,
    CodeExportController,
    CodeExportDownloadController,
  ],
  providers: [
    SiteBuildService,
    CodeStoreService,
    SiteScreenshotService,
    CodeSavedHooks,
    SlugFollower,
    CodeSaveLimiter,
    CodeExportService,
    CodeTreeService,
  ],
  exports: [SiteBuildService, CodeStoreService, SiteScreenshotService, CodeSavedHooks],
})
export class CodeModule {}
