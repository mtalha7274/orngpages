import {
  AuthSessionSchema,
  type ChangePasswordRequest,
  type DeleteAccountBody,
  type SignInMethods,
  type ForgotPasswordRequest,
  type LoginRequest,
  type ResendVerificationRequest,
  type ResetPasswordRequest,
  SessionUserSchema,
  type SignupRequest,
  SignupResponseSchema,
  type UpdateProfileRequest,
  type VerifyEmailRequest,
  VerifyEmailResponseSchema,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

// Auth endpoints never use the bearer token: a 401 here means "wrong credentials", not "refresh and retry".
const PUBLIC = { authenticated: false } as const;

/** No session: the account signs in when the email link is opened (`verifyEmail`). */
export function signup(input: SignupRequest) {
  return apiRequest('/auth/signup', {
    ...PUBLIC,
    method: 'POST',
    body: input,
    schema: SignupResponseSchema,
    alwaysValidate: true,
  });
}

export function login(input: LoginRequest) {
  return apiRequest('/auth/login', {
    ...PUBLIC,
    method: 'POST',
    body: input,
    schema: AuthSessionSchema,
    alwaysValidate: true,
  });
}

/** ADMIN-PLAN A4.1: trades an "Open as user" link's one-time token for an owner session. */
export function startImpersonation(token: string) {
  return apiRequest('/auth/impersonate', {
    ...PUBLIC,
    method: 'POST',
    body: { token },
    schema: AuthSessionSchema,
    alwaysValidate: true,
  });
}

export function logout() {
  return apiRequest('/auth/logout', { ...PUBLIC, method: 'POST' });
}

export function requestPasswordReset(input: ForgotPasswordRequest) {
  return apiRequest('/auth/forgot-password', { ...PUBLIC, method: 'POST', body: input });
}

export function resetPassword(input: ResetPasswordRequest) {
  return apiRequest('/auth/reset-password', { ...PUBLIC, method: 'POST', body: input });
}

/** Verifies the email and signs in, with the landing description saved at signup. */
export function verifyEmail(input: VerifyEmailRequest) {
  return apiRequest('/auth/verify-email', {
    ...PUBLIC,
    method: 'POST',
    body: input,
    schema: VerifyEmailResponseSchema,
    alwaysValidate: true,
  });
}

export function resendVerificationEmail(input: ResendVerificationRequest) {
  return apiRequest('/auth/resend-verification', { ...PUBLIC, method: 'POST', body: input });
}

export function logoutAll() {
  return apiRequest('/auth/logout-all', { method: 'POST' });
}

export function updateProfile(input: UpdateProfileRequest) {
  return apiRequest('/me', {
    method: 'PATCH',
    body: input,
    schema: SessionUserSchema,
    alwaysValidate: true,
  });
}

export function changePassword(input: ChangePasswordRequest) {
  return apiRequest('/me/change-password', { method: 'POST', body: input });
}

export function deleteAccount(input: DeleteAccountBody) {
  return apiRequest('/me', { method: 'DELETE', body: input });
}

/** ANALYTICS-SEO-PLAN AS8.5: how this account signs in. */
export function signInMethodsQuery() {
  return queryOptions({
    queryKey: ['me', 'sign-in-methods'],
    queryFn: ({ signal }) => apiRequest<SignInMethods>('/me/sign-in-methods', { signal }),
  });
}

export function disconnectGoogle() {
  return apiRequest('/me/sign-in-methods/google', { method: 'DELETE' });
}

/** AS8.5: where to send the browser for a fresh Google sign-in that confirms deleting the account. */
export function startGoogleReauth() {
  return apiRequest<{ url: string }>('/auth/google/reauth', { method: 'POST' });
}

/** B14.1.6: a full JSON export for a data access request — not schema-validated since it's not a UI
 * contract, just a blob the caller downloads as-is. */
export function exportAccountData(): Promise<unknown> {
  return apiRequest('/me/export');
}

export function currentUserQuery() {
  return queryOptions({
    queryKey: queryKeys.currentUser(),
    queryFn: ({ signal }) => apiRequest('/me', { schema: SessionUserSchema, signal }),
  });
}
