import { ConnectDomainRequestSchema, DomainStateSchema } from '@repo/shared/domains';
import { createZodDto } from 'nestjs-zod';

export class DomainStateDto extends createZodDto(DomainStateSchema) {}
export class ConnectDomainRequestDto extends createZodDto(ConnectDomainRequestSchema) {}
