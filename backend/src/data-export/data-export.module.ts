import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminAuditModule } from '../admin/admin-audit.module';
import { AppRecordsModule } from '../apps/app-records.module';
import { StoreOwnerModule } from '../apps/store/store-owner.module';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ContactEntity, ProjectEntity, ProjectLogEntryEntity } from '../database/entities';
import { DataExportController } from './data-export.controller';
import { DataExportService } from './data-export.service';

/** CODE-EXPORT-PLAN CE6.1: Download your data (api process). Registered once, in `AppModule`. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, ContactEntity, ProjectLogEntryEntity]),
    AppRecordsModule,
    StoreOwnerModule,
    AdminAuditModule,
  ],
  controllers: [DataExportController],
  providers: [DataExportService, ProjectAccessGuard],
})
export class DataExportModule {}
