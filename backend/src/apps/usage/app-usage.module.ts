import { Module } from '@nestjs/common';
import { AppDbModule } from '../app-db.module';
import { AppAllowanceService } from './app-allowance.service';

/** OFFER-PLAN OF4: app allowances, for the runtime's writes (`apps` process) and the owner's meters (`api`). */
@Module({
  imports: [AppDbModule],
  providers: [AppAllowanceService],
  exports: [AppAllowanceService],
})
export class AppUsageModule {}
