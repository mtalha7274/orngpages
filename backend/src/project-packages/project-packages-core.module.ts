import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppDbModule } from '../apps/app-db.module';
import { AuthModule } from '../auth/auth.module';
import { CodeModule } from '../code/code.module';
import { ProjectEntity, ProjectPackageEntity } from '../database/entities';
import { ArrivalService } from '../projects/arrival.service';
import { SlugService } from '../projects/slug.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { PackageExportService } from './package-export.service';
import { PackageImportService } from './package-import.service';

/**
 * SELF-HOSTED-TO-HOSTED OS6.1 to OS6.26: a project to a file and back. The api starts jobs and takes uploads; the
 * worker builds and reads the files. Both import this.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, ProjectPackageEntity]),
    AuthModule,
    AppDbModule,
    CodeModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.packages }),
  ],
  providers: [PackageExportService, PackageImportService, SlugService, ArrivalService],
  exports: [PackageExportService, PackageImportService],
})
export class ProjectPackagesCoreModule {}
