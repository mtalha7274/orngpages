import { APP_FILTER } from '@nestjs/core';
import { AllExceptionsFilter } from './filters/all-exceptions.filter';
import { VALIDATION_PROVIDERS } from './validation.providers';

/** Cross-cutting providers every HTTP process (`api`, `sites`) registers (B1.3). */
export const GLOBAL_PROVIDERS = [
  ...VALIDATION_PROVIDERS,
  { provide: APP_FILTER, useClass: AllExceptionsFilter },
];
