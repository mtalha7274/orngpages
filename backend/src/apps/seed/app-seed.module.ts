import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetsModule } from '../../assets/assets.module';
import { CodeModule } from '../../code/code.module';
import { ProjectFileEntity } from '../../database/entities';
import { AppDbModule } from '../app-db.module';
import { AppRecordsModule } from '../app-records.module';
import { AppSeedService } from './app-seed.service';

/**
 * BUILDER-ENHANCEMENTS J4/J5: an app's sample data (`app/seed.json`) loaded into its preview on every save that
 * changes it. One registration point: imported by the api (owner edits, undo) and the worker (the agent's writes).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectFileEntity]),
    AppDbModule,
    AppRecordsModule,
    AssetsModule,
    CodeModule,
  ],
  providers: [AppSeedService],
  exports: [AppSeedService],
})
export class AppSeedModule {}
