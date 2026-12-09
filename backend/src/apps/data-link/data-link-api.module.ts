import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectOwnerGuard } from '../../auth/project-owner.guard';
import { ProjectEntity } from '../../database/entities';
import { DataLinkController } from './data-link.controller';

/** SD1.4: the Data settings routes (api process only). */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectEntity])],
  controllers: [DataLinkController],
  providers: [ProjectOwnerGuard],
})
export class DataLinkApiModule {}
