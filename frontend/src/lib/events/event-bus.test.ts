import { type ServerEvent, ServerEventSchema } from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import { emitServerEvent, onServerEvent } from './event-bus';

const notification = {
  type: 'notification.created' as const,
  notificationId: 'notification-1',
};

describe('event bus (F10.6.1)', () => {
  it('delivers an event only to handlers of its type, until they unsubscribe', () => {
    const onNotification = vi.fn<(event: ServerEvent) => void>();
    const onDomain = vi.fn<(event: ServerEvent) => void>();
    const offNotification = onServerEvent('notification.created', onNotification);
    const offDomain = onServerEvent('domain.updated', onDomain);

    emitServerEvent(notification);
    expect(onNotification).toHaveBeenCalledWith(notification);
    expect(onDomain).not.toHaveBeenCalled();

    offNotification();
    emitServerEvent(notification);
    expect(onNotification).toHaveBeenCalledTimes(1);
    offDomain();
  });

  it('validates events against the shared schema', () => {
    expect(ServerEventSchema.safeParse(notification).success).toBe(true);
    expect(ServerEventSchema.safeParse({ ...notification, notificationId: '' }).success).toBe(
      false,
    );
    expect(ServerEventSchema.safeParse({ type: 'notification.deleted' }).success).toBe(false);
  });
});
