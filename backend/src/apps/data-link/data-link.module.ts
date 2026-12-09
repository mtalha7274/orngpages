import { Global, Module } from '@nestjs/common';
import { CodeModule } from '../../code/code.module';
import { AppDbModule } from '../app-db.module';
import { DataLinkService } from './data-link.service';

/** SHARED-DATA-PLAN SD1.3: links between projects' data, and the copy of a home's setup after its saves (api and worker,
 * where code is saved). */
@Global()
@Module({
  imports: [CodeModule, AppDbModule],
  providers: [DataLinkService],
  exports: [DataLinkService],
})
export class DataLinkModule {}
