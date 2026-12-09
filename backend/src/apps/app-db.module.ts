import { Module } from '@nestjs/common';
import { AppDataService } from './app-data.service';
import { AppDocService } from './app-doc.service';
import { AppDbService } from './app-db.service';

/** DY1.4: `withAppScope` for any process that touches app tables (`apps`, `api` owner routes, `worker` jobs). */
@Module({
  providers: [AppDbService, AppDataService, AppDocService],
  exports: [AppDbService, AppDataService, AppDocService],
})
export class AppDbModule {}
