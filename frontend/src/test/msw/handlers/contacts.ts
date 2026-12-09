import type { ContactDetail } from '@repo/shared/contacts';
import { http, HttpResponse } from 'msw';
import { notFound } from './responses';

/** One lead per test project: the Leads tab's list, drawer and updates. */
function lead(): ContactDetail {
  const at = new Date(Date.now() - 3_600_000).toISOString();
  const message = 'Do you have time for a pool cleaning next week?';
  return {
    id: 'contact-1',
    name: 'Jordan Blake',
    email: 'jordan@example.com',
    phone: null,
    status: 'NEW',
    source: 'contact-form:contact',
    message,
    fields: [],
    formKey: 'contact',
    notes: null,
    returning: false,
    createdAt: at,
    updatedAt: at,
    activity: [{ type: 'submission', message, at }],
  };
}

const leads = new Map<string, ContactDetail>();
const find = (projectId: unknown, contactId: unknown) => {
  const key = `${String(projectId)}:${String(contactId)}`;
  if (contactId === 'contact-1' && !leads.has(key)) leads.set(key, lead());
  return leads.get(key) ?? null;
};

export const contactHandlers = [
  // CLONE-IMPORT-PLAN LF3.1: one form, so no form filter.
  http.get('*/api/v1/projects/:projectId/contacts/forms', () =>
    HttpResponse.json({ forms: [{ formKey: 'contact', count: 1 }] }),
  ),
  http.get('*/api/v1/projects/:projectId/form-origins', ({ params }) =>
    HttpResponse.json({
      origins: [],
      endpoint: `http://localhost:3010/api/v1/forms/${String(params.projectId)}`,
      ownEndpoint: null,
    }),
  ),
  http.get('*/api/v1/projects/:projectId/contacts', ({ params }) => {
    const item = find(params.projectId, 'contact-1')!;
    const { activity: _activity, ...contact } = item;
    return HttpResponse.json({
      items: [contact],
      nextCursor: null,
      total: 1,
      statusCounts: { NEW: 0, CONTACTED: 0, BOOKED: 0, LOST: 0, [item.status]: 1 },
    });
  }),
  http.get('*/api/v1/projects/:projectId/contacts/:contactId', ({ params }) => {
    const item = find(params.projectId, params.contactId);
    return item ? HttpResponse.json(item) : notFound();
  }),
  http.patch('*/api/v1/projects/:projectId/contacts/:contactId', async ({ params, request }) => {
    const item = find(params.projectId, params.contactId);
    if (!item) return notFound();
    const change = (await request.json()) as { status?: ContactDetail['status']; note?: string };
    if (change.status) item.status = change.status;
    if (change.note) item.notes = item.notes ? `${item.notes}\n${change.note}` : change.note;
    return HttpResponse.json(item);
  }),
];
