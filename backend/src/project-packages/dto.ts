import {
  CompleteImportRequestSchema,
  ExportPackageRequestSchema,
  StartImportRequestSchema,
} from '@repo/shared';
import { createZodDto } from 'nestjs-zod';

export class ExportPackageRequestDto extends createZodDto(ExportPackageRequestSchema) {}
export class StartImportRequestDto extends createZodDto(StartImportRequestSchema) {}
export class CompleteImportRequestDto extends createZodDto(CompleteImportRequestSchema) {}
