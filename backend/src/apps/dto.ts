import {
  CreateRecordsRequestSchema,
  DeleteRecordsRequestSchema,
  RecordsQuerySchema,
  SaveSecretRequestSchema,
  UpdateRecordsRequestSchema,
} from '@repo/shared/app';
import { createZodDto } from 'nestjs-zod';

export class RecordsQueryDto extends createZodDto(RecordsQuerySchema) {}
export class CreateRecordsRequestDto extends createZodDto(CreateRecordsRequestSchema) {}
export class UpdateRecordsRequestDto extends createZodDto(UpdateRecordsRequestSchema) {}
export class DeleteRecordsRequestDto extends createZodDto(DeleteRecordsRequestSchema) {}

export class SaveSecretRequestDto extends createZodDto(SaveSecretRequestSchema) {}
