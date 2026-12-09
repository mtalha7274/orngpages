import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminActionEntity } from '../database/entities';
import { AdminAuditService } from './admin-audit.service';

/** Standalone so `AuthModule` can log the end of an "Open as user" session without pulling in the admin API. */
@Module({
  imports: [TypeOrmModule.forFeature([AdminActionEntity])],
  providers: [AdminAuditService],
  exports: [AdminAuditService],
})
export class AdminAuditModule {}
