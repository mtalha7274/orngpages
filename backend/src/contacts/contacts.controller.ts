import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ZodSerializerDto } from 'nestjs-zod';
import { CurrentProject } from '../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { ContactsService } from './contacts.service';
import {
  ContactDetailDto,
  ContactFormsDto,
  ContactListDto,
  ContactTableDto,
  ContactTableQueryDto,
  ListContactsQueryDto,
  UpdateContactDto,
} from './dto';

/** The Leads tab: the people who filled in the site's contact form. */
@UseGuards(ProjectAccessGuard)
@NeedsRight('customers')
@Controller('projects/:projectId/contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get()
  @ZodSerializerDto(ContactListDto)
  list(@CurrentProject() project: ProjectEntity, @Query() query: ListContactsQueryDto) {
    return this.contacts.list(
      project.id,
      { status: query.status, q: query.q, form: query.form },
      query.cursor ?? null,
    );
  }

  /** CLONE-IMPORT-PLAN LF3.1: the forms leads came through. */
  @Get('forms')
  @ZodSerializerDto(ContactFormsDto)
  forms(@CurrentProject() project: ProjectEntity) {
    return this.contacts.forms(project.id);
  }

  /** LF3.3: one form's leads as a table (and its CSV, made in the browser). */
  @Get('table')
  @ZodSerializerDto(ContactTableDto)
  table(@CurrentProject() project: ProjectEntity, @Query() query: ContactTableQueryDto) {
    return this.contacts.table(project.id, query.form);
  }

  @Get(':contactId')
  @ZodSerializerDto(ContactDetailDto)
  get(
    @CurrentProject() project: ProjectEntity,
    @Param('contactId', ParseUUIDPipe) contactId: string,
  ) {
    return this.contacts.detail(project.id, contactId);
  }

  @Patch(':contactId')
  @ZodSerializerDto(ContactDetailDto)
  update(
    @CurrentProject() project: ProjectEntity,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Body() body: UpdateContactDto,
  ) {
    return this.contacts.update(project.id, contactId, body);
  }
}
