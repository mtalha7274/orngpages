import { HttpResponse } from 'msw';
import type { ZodError } from 'zod';

export function notFound() {
  return HttpResponse.json(
    { error: { code: 'NOT_FOUND', message: "We couldn't find that." } },
    { status: 404 },
  );
}

export function conflictError(code: string, message: string) {
  return HttpResponse.json({ error: { code, message } }, { status: 409 });
}

export function forbiddenError(code: string, message: string) {
  return HttpResponse.json({ error: { code, message } }, { status: 403 });
}

export function validationError(error: ZodError, message = 'Some answers need attention.') {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_';
    fieldErrors[path] = [...(fieldErrors[path] ?? []), issue.message];
  }
  return HttpResponse.json(
    { error: { code: 'VALIDATION_FAILED', message, details: { fieldErrors } } },
    { status: 422 },
  );
}
