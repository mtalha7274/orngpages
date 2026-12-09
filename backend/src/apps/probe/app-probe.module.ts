import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectFileEntity } from '../../database/entities';
import { AppDbModule } from '../app-db.module';
import { AppSeedModule } from '../seed/app-seed.module';
import { AppProbeService } from './app-probe.service';

/**
 * The interaction probe: an app's forms and buttons pressed in the preview after a build, and every save the server
 * refuses reported (no model call). One registration point: the agent worker imports it for the finish pass.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectFileEntity]), AppDbModule, AppSeedModule],
  providers: [AppProbeService],
  exports: [AppProbeService],
})
export class AppProbeModule {}
