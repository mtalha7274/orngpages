import type { AuthSession } from '@repo/shared';
import { http, HttpResponse } from 'msw';
import { testSession } from '../../fixtures';
import { getMockDb, saveMockDb } from '../db';
import { forbiddenError } from './responses';

async function sessionFrom(request: Request): Promise<AuthSession> {
  const body: unknown = await request.json().catch(() => ({}));
  const email =
    typeof body === 'object' && body !== null && 'email' in body && typeof body.email === 'string'
      ? body.email
      : null;
  return {
    ...testSession,
    user: { ...testSession.user, email: email?.trim().toLowerCase() || testSession.user.email },
  };
}

/** Auth backed by the mock db: signing up or in creates a session that refresh restores. Tests override per case. */
export const authHandlers = [
  http.post('*/api/v1/auth/refresh', () => {
    const { session } = getMockDb();
    return session
      ? HttpResponse.json(session)
      : HttpResponse.json(
          { error: { code: 'UNAUTHORIZED', message: 'Not signed in' } },
          { status: 401 },
        );
  }),
  http.post('*/api/v1/auth/signup', async ({ request }) => {
    getMockDb().session = await sessionFrom(request);
    saveMockDb();
    return HttpResponse.json(getMockDb().session, { status: 201 });
  }),
  http.post('*/api/v1/auth/login', async ({ request }) => {
    getMockDb().session = await sessionFrom(request);
    saveMockDb();
    return HttpResponse.json(getMockDb().session);
  }),
  http.post('*/api/v1/auth/logout', () => {
    getMockDb().session = null;
    saveMockDb();
    return new HttpResponse(null, { status: 204 });
  }),
  http.post('*/api/v1/auth/forgot-password', () => new HttpResponse(null, { status: 204 })),
  http.post('*/api/v1/auth/reset-password', () => new HttpResponse(null, { status: 204 })),
  http.post('*/api/v1/auth/verify-email', () => new HttpResponse(null, { status: 204 })),
  http.post('*/api/v1/auth/resend-verification', () => new HttpResponse(null, { status: 204 })),
  http.post('*/api/v1/auth/logout-all', () => {
    getMockDb().session = null;
    saveMockDb();
    return new HttpResponse(null, { status: 204 });
  }),
  http.get('*/api/v1/me', () => HttpResponse.json(getMockDb().session?.user ?? testSession.user)),
  http.patch('*/api/v1/me', async ({ request }) => {
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as { name?: string | null };
    if (db.session) {
      db.session = { ...db.session, user: { ...db.session.user, name: body.name ?? null } };
      saveMockDb();
    }
    return HttpResponse.json(db.session?.user ?? { ...testSession.user, name: body.name ?? null });
  }),
  http.post('*/api/v1/me/change-password', async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { currentPassword?: string };
    // Any password other than the placeholder "wrong-password" the account form uses to demo the error succeeds.
    if (body.currentPassword === 'wrong-password') {
      return forbiddenError('INCORRECT_PASSWORD', "That's not your current password.");
    }
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete('*/api/v1/me', async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { password?: string };
    if (body.password === 'wrong-password') {
      return forbiddenError('INCORRECT_PASSWORD', "That's not your password.");
    }
    getMockDb().session = null;
    saveMockDb();
    return new HttpResponse(null, { status: 204 });
  }),
];
