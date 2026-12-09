import { http, HttpResponse } from 'msw';
import { getMockDb, saveMockDb } from '../db';
import { notFound } from './responses';

export const notificationHandlers = [
  http.get('*/api/v1/notifications', () => {
    const items = getMockDb().notifications;
    const unreadCount = items.filter((notification) => !notification.read).length;
    return HttpResponse.json({ items, unreadCount });
  }),

  http.post('*/api/v1/notifications/:notificationId/read', ({ params }) => {
    const notification = getMockDb().notifications.find(
      (entry) => entry.id === params.notificationId,
    );
    if (!notification) {
      return notFound();
    }
    notification.read = true;
    saveMockDb();
    return HttpResponse.json(notification);
  }),

  http.post('*/api/v1/notifications/read-all', () => {
    for (const notification of getMockDb().notifications) {
      notification.read = true;
    }
    saveMockDb();
    return new HttpResponse(null, { status: 204 });
  }),
];
