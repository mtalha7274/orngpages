import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { EntitlementModule } from '../plans/entitlement.module';
import { CodeModule } from '../code/code.module';
import { DeploymentEntity, ProjectEntity, UserEntity } from '../database/entities';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { FormIngestionModule } from '../site-host/form-ingestion.module';
import { FormOriginsController } from './form-origins.controller';
import { FormsApiController } from './forms-api.controller';
import { HeadFormsService } from './head-forms.service';
import { OutsideFormsService } from './outside-forms.service';

/** CODE-EXPORT-PLAN CE4: lead forms on an exported copy of a site (api process only). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, DeploymentEntity, UserEntity]),
    FormIngestionModule,
    CodeModule,
    EntitlementModule,
    NotificationsModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }),
  ],
  controllers: [FormsApiController, FormOriginsController],
  providers: [HeadFormsService, OutsideFormsService, ProjectAccessGuard],
})
export class FormsApiModule {}
