import {
  ProjectSettingsSchema,
  SiteIconSchema,
  ProjectTransferSchema,
  TransferInvitationSchema,
  TransferAcceptedSchema,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';
const base = (id: string) => `/projects/${encodeURIComponent(id)}`;
export const settingsKey = (id: string) => [...queryKeys.project(id), 'settings'] as const;
export function settingsQuery(id: string) {
  return queryOptions({
    queryKey: settingsKey(id),
    queryFn: ({ signal }) =>
      apiRequest(`${base(id)}/settings`, { schema: ProjectSettingsSchema, signal }),
    refetchInterval: 30_000,
  });
}
export function sendTransfer(id: string, email: string, keepSender = false) {
  return apiRequest(`${base(id)}/transfer`, {
    method: 'POST',
    body: { email, ...(keepSender ? { keepSender } : {}) },
    schema: ProjectTransferSchema,
  });
}
export function resendTransfer(id: string) {
  return apiRequest(`${base(id)}/transfer/resend`, {
    method: 'POST',
    schema: ProjectTransferSchema,
  });
}
export function cancelTransfer(id: string) {
  return apiRequest(`${base(id)}/transfer`, { method: 'DELETE' });
}
export function invitationQuery(token: string) {
  return queryOptions({
    queryKey: ['transfer-invitation', token],
    queryFn: ({ signal }) =>
      apiRequest(`/project-transfers/${encodeURIComponent(token)}`, {
        schema: TransferInvitationSchema,
        signal,
      }),
    retry: false,
  });
}
export function acceptTransfer(token: string, keepSender?: boolean) {
  return apiRequest(`/project-transfers/${encodeURIComponent(token)}/accept`, {
    method: 'POST',
    body: keepSender === undefined ? {} : { keepSender },
    schema: TransferAcceptedSchema,
  });
}

/** The browser tab icon of the project's sites. */
export const siteIconKey = (id: string) => [...queryKeys.project(id), 'site-icon'] as const;
export function siteIconQuery(id: string) {
  return queryOptions({
    queryKey: siteIconKey(id),
    queryFn: ({ signal }) =>
      apiRequest(`${base(id)}/site-icon`, { schema: SiteIconSchema, signal }),
  });
}
export function setSiteIcon(id: string, assetId: string | null) {
  return apiRequest(`${base(id)}/site-icon`, {
    method: 'PUT',
    body: { assetId },
    schema: SiteIconSchema,
  });
}
