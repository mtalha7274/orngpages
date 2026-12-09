import {
  type ContactDetail,
  ContactDetailSchema,
  type ContactForms,
  ContactFormsSchema,
  type ContactTable,
  ContactTableSchema,
  type ContactList,
  ContactListSchema,
  type UpdateContact,
} from '@repo/shared/contacts';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { type ContactFilters, queryKeys } from '@/lib/api/query-keys';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/contacts`;

function buildParams(filters: ContactFilters, cursor: string | null): string {
  const params = new URLSearchParams();
  if (filters.status && filters.status.length > 0) {
    params.set('status', filters.status.join(','));
  }
  if (filters.q) {
    params.set('q', filters.q);
  }
  if (filters.form) {
    params.set('form', filters.form);
  }
  if (cursor) {
    params.set('cursor', cursor);
  }
  return params.toString();
}

/** The Leads tab: newest first, a page at a time. */
export function contactsQuery(projectId: string, filters: ContactFilters) {
  return infiniteQueryOptions({
    queryKey: queryKeys.contacts(projectId, filters),
    queryFn: ({ pageParam, signal }): Promise<ContactList> =>
      apiRequest(`${base(projectId)}?${buildParams(filters, pageParam)}`, {
        schema: ContactListSchema,
        alwaysValidate: true,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/** LF3.1: the forms leads came through, for the form filter. */
export function contactFormsQuery(projectId: string) {
  return queryOptions({
    queryKey: ['projects', projectId, 'contacts', 'forms'] as const,
    queryFn: ({ signal }): Promise<ContactForms> =>
      apiRequest(`${base(projectId)}/forms`, { schema: ContactFormsSchema, signal }),
  });
}

/** LF3.3: one form's leads with a column per field. */
export function contactTableQuery(projectId: string, formKey: string) {
  return queryOptions({
    queryKey: ['projects', projectId, 'contacts', 'table', formKey] as const,
    queryFn: ({ signal }): Promise<ContactTable> =>
      apiRequest(`${base(projectId)}/table?form=${encodeURIComponent(formKey)}`, {
        schema: ContactTableSchema,
        signal,
      }),
  });
}

export function contactDetailQuery(projectId: string, contactId: string) {
  return queryOptions({
    queryKey: queryKeys.contact(projectId, contactId),
    queryFn: ({ signal }): Promise<ContactDetail> =>
      apiRequest(`${base(projectId)}/${encodeURIComponent(contactId)}`, {
        schema: ContactDetailSchema,
        alwaysValidate: true,
        signal,
      }),
  });
}

/** A status change, a note or a spam mark; returns the lead as it is now. */
export function updateContact(
  projectId: string,
  contactId: string,
  change: Omit<UpdateContact, 'timezone'>,
): Promise<ContactDetail> {
  return apiRequest(`${base(projectId)}/${encodeURIComponent(contactId)}`, {
    method: 'PATCH',
    body: { ...change, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    schema: ContactDetailSchema,
  });
}
