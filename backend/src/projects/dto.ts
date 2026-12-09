import {
  CompleteIntakeResponseSchema,
  CreateProjectRequestSchema,
  IntakeDraftSchema,
  ProjectListSchema,
  ProjectSchema,
  RenameProjectRequestSchema,
  SetSiteIconSchema,
  SiteIconSchema,
  SlugSchema,
} from '@repo/shared';
import { SlugAvailabilitySchema } from '@repo/shared/publish';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class CreateProjectRequestDto extends createZodDto(CreateProjectRequestSchema) {}
export class ProjectDto extends createZodDto(ProjectSchema) {}
export class ProjectListDto extends createZodDto(ProjectListSchema) {}
export class CompleteIntakeResponseDto extends createZodDto(CompleteIntakeResponseSchema) {}
export class SlugAvailabilityDto extends createZodDto(SlugAvailabilitySchema) {}
export class IntakePatchDto extends createZodDto(IntakeDraftSchema) {}

export const UpdateProjectNameRequestSchema = RenameProjectRequestSchema;
export class SiteIconDto extends createZodDto(SiteIconSchema) {}
export class SetSiteIconDto extends createZodDto(SetSiteIconSchema) {}
export class UpdateProjectNameRequestDto extends createZodDto(UpdateProjectNameRequestSchema) {}

export const UpdateSlugRequestSchema = z.object({ slug: SlugSchema });
export class UpdateSlugRequestDto extends createZodDto(UpdateSlugRequestSchema) {}
