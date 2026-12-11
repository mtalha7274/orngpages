import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ProjectEntity } from '../database/entities';
import { ContactsController } from './contacts.controller';
import { ContactsModule } from './contacts.module';

/** Api process only: the Leads tab's routes (`/projects/:projectId/contacts`). */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectEntity]), ContactsModule],
  controllers: [ContactsController],
  providers: [ProjectAccessGuard],
})
export class ContactsApiModule {}
