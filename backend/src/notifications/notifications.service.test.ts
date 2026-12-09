import { describe, expect, it, vi } from 'vitest';
import type { NotificationEntity } from '../database/entities';
import { NotificationsService } from './notifications.service';

class FakeNotificationsRepo {
  rows: Partial<NotificationEntity>[] = [];
  find = vi.fn<() => Promise<Partial<NotificationEntity>[]>>(async () =>
    this.rows.filter((row) => row.emailSentAt === null),
  );
}

function serviceWith(rows: Partial<NotificationEntity>[]) {
  const repo = new FakeNotificationsRepo();
  repo.rows = rows;
  const queue = { add: vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined) };
  const events = { publish: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) };
  const service = new NotificationsService(
    repo as never,
    queue as never,
    events as never,
    {} as never,
  );
  return { service, queue };
}

describe('NotificationsService.sweepUnsentEmails (B14.4.1)', () => {
  it('re-enqueues unsent notifications with a deterministic job id', async () => {
    const { service, queue } = serviceWith([
      { id: 'notif-1', emailSentAt: null },
      { id: 'notif-2', emailSentAt: null },
    ]);
    await service.sweepUnsentEmails();
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenCalledWith(
      'send-notification-email',
      { notificationId: 'notif-1' },
      { jobId: 'send-notification-email-notif-1' },
    );
    expect(queue.add).toHaveBeenCalledWith(
      'send-notification-email',
      { notificationId: 'notif-2' },
      { jobId: 'send-notification-email-notif-2' },
    );
  });

  it('does nothing when there is nothing unsent', async () => {
    const { service, queue } = serviceWith([]);
    await service.sweepUnsentEmails();
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('NotificationsService.create (B14.4.1)', () => {
  it('enqueues the email with the same deterministic job id shape the sweep uses', async () => {
    const saved = { id: 'notif-3', userId: 'user-1', emailSentAt: null } as NotificationEntity;
    const repo = {
      save: vi.fn<() => Promise<NotificationEntity>>().mockResolvedValue(saved),
      create: vi.fn<() => NotificationEntity>().mockReturnValue(saved),
    };
    const queue = { add: vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined) };
    const events = { publish: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) };
    const service = new NotificationsService(
      repo as never,
      queue as never,
      events as never,
      {} as never,
    );

    await service.create('user-1', null, 'PUBLISH_FAILED', {});

    expect(queue.add).toHaveBeenCalledWith(
      'send-notification-email',
      { notificationId: 'notif-3' },
      { jobId: 'send-notification-email-notif-3' },
    );
  });
});
