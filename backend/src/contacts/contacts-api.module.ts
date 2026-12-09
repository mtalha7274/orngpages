import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectOwnerGuard } from '../auth/project-owner.guard';
import { ProjectEntity } from '../database/entities';
import { ContactsController } from './contacts.controller';
import { ContactsModule } from './contacts.module';

/** Api process only: the Leads tab's routes (`/projects/:projectId/contacts`). */
@Module({
  imports: [TypeOrmModule.forFeature([ProjectEntity]), ContactsModule],
  controllers: [ContactsController],
  providers: [ProjectOwnerGuard],
})
export class ContactsApiModule {}
