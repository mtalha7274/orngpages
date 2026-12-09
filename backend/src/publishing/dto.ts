import { ProjectSchema } from '@repo/shared';
import { DeploymentSchema, PublishReadinessSchema } from '@repo/shared/publish';
import { createZodDto } from 'nestjs-zod';

export class DeploymentDto extends createZodDto(DeploymentSchema) {}
export class PublishReadinessDto extends createZodDto(PublishReadinessSchema) {}
export class UnpublishResponseDto extends createZodDto(ProjectSchema) {}
