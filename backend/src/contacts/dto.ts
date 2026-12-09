import {
  ContactDetailSchema,
  ContactFormsSchema,
  ContactListSchema,
  ContactTableSchema,
  ContactStatusSchema,
  UpdateContactSchema,
} from '@repo/shared/contacts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class ContactListDto extends createZodDto(ContactListSchema) {}
export class ContactDetailDto extends createZodDto(ContactDetailSchema) {}
export class UpdateContactDto extends createZodDto(UpdateContactSchema) {}
export class ContactFormsDto extends createZodDto(ContactFormsSchema) {}
export class ContactTableDto extends createZodDto(ContactTableSchema) {}

const csv = z.string().transform((value) => value.split(',').filter(Boolean));

export const ListContactsQuerySchema = z.object({
  status: csv.pipe(z.array(ContactStatusSchema)).optional(),
  q: z.string().trim().max(200).optional(),
  /** LF3.1: one form's leads. */
  form: z.string().trim().min(1).max(40).optional(),
  cursor: z.string().optional(),
});
export class ListContactsQueryDto extends createZodDto(ListContactsQuerySchema) {}

export const ContactTableQuerySchema = z.object({ form: z.string().trim().min(1).max(40) });
export class ContactTableQueryDto extends createZodDto(ContactTableQuerySchema) {}
