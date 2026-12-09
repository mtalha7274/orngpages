import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ContactActivityEntity, ContactEntity } from '../database/entities';
import { ContactsService } from './contacts.service';

/**
 * `ContactsService` only, shared by the api process (`ContactsApiModule`) and the sites process's form ingestion.
 * No controller and no `AuthModule` here on purpose: `AuthModule` registers `JwtAuthGuard` globally, which would lock
 * the public `sites` process out of its own pages.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ContactEntity, ContactActivityEntity])],
  providers: [ContactsService],
  exports: [ContactsService],
})
export class ContactsModule {}
