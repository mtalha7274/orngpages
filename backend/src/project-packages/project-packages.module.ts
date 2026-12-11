import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ProjectEntity } from '../database/entities';
import {
  ProjectImportController,
  ProjectPackageController,
  ProjectPackageDownloadController,
} from './project-packages.controller';
import { ProjectPackagesCoreModule } from './project-packages-core.module';

/** The api side of OS6: "Export project", its download, and "Import a project". */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectEntity]), AuthModule, ProjectPackagesCoreModule],
  controllers: [
    ProjectPackageController,
    ProjectPackageDownloadController,
    ProjectImportController,
  ],
})
export class ProjectPackagesModule {}
