import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectAccessGuard } from '../../auth/project-access.guard';
import { ProjectEntity } from '../../database/entities';
import { DataLinkController } from './data-link.controller';

/** SD1.4: the Data settings routes (api process only). */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectEntity])],
  controllers: [DataLinkController],
  providers: [ProjectAccessGuard],
})
export class DataLinkApiModule {}
