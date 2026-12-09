import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';

/**
 * Global request validation (`ZodValidationPipe`, B1.3.2) and response serialization
 * (`ZodSerializerInterceptor`, B1.3.4): a controller method tagged `@ZodSerializerDto(ResponseDto)` has its
 * return value re-parsed against that DTO's schema before it leaves the process, so fields like
 * `passwordHash` or `tokenHash` can never leak just because they happened to be on the entity.
 */
export const VALIDATION_PROVIDERS = [
  { provide: APP_PIPE, useClass: ZodValidationPipe },
  { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
];
