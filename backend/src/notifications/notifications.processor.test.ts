import { ORDER_EMAILS_PER_DAY } from '@repo/shared/app';
import { describe, expect, it, vi } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import type { MailMessage } from '../mail/mail-transport';
import { NotificationsProcessor } from './notifications.processor';

const MESSAGE = {
  id: 'n1',
  userId: 'u1',
  projectId: 'p1',
  type: 'NEW_LEAD',
  payload: {
    name: 'Jordan Blake',
    email: 'jordan@example.com',
    phone: null,
    message: 'Quote please',
    source: 'contact-form:main',
  },
};

function setup() {
  const sent: MailMessage[] = [];
  const notifications = {
    findById: vi.fn<() => Promise<unknown>>().mockResolvedValue(MESSAGE),
    markEmailSent: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
  const users = {
    findOne: vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ id: 'u1', email: 'owner@example.com' }),
  };
  const projects = {
    findOne: vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ id: 'p1', name: 'Blue Lagoon Pools' }),
  };
  const mail = {
    send: vi.fn<(message: MailMessage) => Promise<void>>(
      async (message) => void sent.push(message),
    ),
  };
  const alerts = { send: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) };
  const processor = new NotificationsProcessor(
    notifications as never,
    users as never,
    projects as never,
    {} as never,
    mail,
    new AppConfigService({
      ROOT_DOMAIN: 'orng.site',
      APP_URL: 'https://app.example.com',
      API_URL: 'https://api.example.com',
    }),
    alerts as never,
  );
  return { processor, sent, notifications, alerts };
}

/** Every message from a site's contact form emails the site's owner (B11.5.1), with the visitor's details and a
 * reply-to straight back to them, and pings their phone. */
describe('NotificationsProcessor: form messages', () => {
  it('emails the owner for each message', async () => {
    const { processor, sent, notifications } = setup();

    await processor.process({
      name: 'send-notification-email',
      data: { notificationId: 'n1' },
      opts: {},
      attemptsMade: 0,
    } as never);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('owner@example.com');
    expect(sent[0]!.subject).toBe('New message on Blue Lagoon Pools from Jordan Blake');
    expect(sent[0]!.replyTo).toBe('jordan@example.com');
    expect(sent[0]!.html).toContain('Quote please');
    expect(sent[0]!.html).toContain('mailto:jordan@example.com');
    expect(notifications.markEmailSent).toHaveBeenCalledWith('n1');
  });

  it('sends the phone alert, pointing at the project', async () => {
    const { processor, alerts } = setup();

    await processor.process({
      name: 'send-message-alert',
      data: { notificationId: 'n1' },
      opts: {},
      attemptsMade: 0,
    } as never);

    expect(alerts.send).toHaveBeenCalledWith('u1', {
      title: 'New message on Blue Lagoon Pools',
      body: 'Jordan Blake: Quote please',
      url: '/projects/p1',
      tag: 'message-n1',
    });
  });
});

const ORDER = {
  id: 'o-n1',
  userId: 'u1',
  projectId: 'p1',
  type: 'NEW_ORDER',
  payload: {
    orderId: 'o1',
    number: 1012,
    name: 'Ayesha Khan',
    email: 'ayesha@example.com',
    total: 'Rs 1,800',
    fulfilment: 'PICKUP',
    lines: ['2 × Chocolate cake'],
  },
};

const job = (name: string, data: unknown = {}) =>
  ({ name, data, opts: {}, attemptsMade: 0 }) as never;

/** STORE-RETURN-PLAN SR0.2: one email per order up to the day's cap, then a summary the next morning. */
describe('NotificationsProcessor: order emails', () => {
  it('emails each order up to the cap, replying to the buyer', async () => {
    const { processor, sent, notifications } = setup();
    notifications.findById.mockResolvedValue(ORDER);
    Object.assign(notifications, {
      countSince: vi.fn<() => Promise<number>>().mockResolvedValue(ORDER_EMAILS_PER_DAY),
    });

    await processor.process(job('send-notification-email', { notificationId: 'o-n1' }));

    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('New order on Blue Lagoon Pools: #1012, Rs 1,800');
    expect(sent[0]!.replyTo).toBe('ayesha@example.com');
  });

  it('past the cap, sends nothing now and marks it handled (the bell and push still come)', async () => {
    const { processor, sent, notifications } = setup();
    notifications.findById.mockResolvedValue(ORDER);
    Object.assign(notifications, {
      countSince: vi.fn<() => Promise<number>>().mockResolvedValue(ORDER_EMAILS_PER_DAY + 1),
    });

    await processor.process(job('send-notification-email', { notificationId: 'o-n1' }));

    expect(sent).toHaveLength(0);
    expect(notifications.markEmailSent).toHaveBeenCalledWith('o-n1');
  });

  it("the morning summary lists only yesterday's orders that weren't emailed, once per account", async () => {
    const { processor, sent, notifications } = setup();
    const orders = Array.from({ length: ORDER_EMAILS_PER_DAY + 2 }, (_, index) => ({
      ...ORDER,
      payload: { ...ORDER.payload, number: 1001 + index, name: `Buyer ${index + 1}` },
    }));
    Object.assign(notifications, {
      ordersOverCap: vi
        .fn<() => Promise<Map<string, unknown[]>>>()
        .mockResolvedValue(new Map([['u1', orders]])),
    });

    await processor.process(job('send-order-summaries'));

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('owner@example.com');
    expect(sent[0]!.subject).toBe(`${ORDER_EMAILS_PER_DAY + 2} orders yesterday`);
    expect(sent[0]!.html).toContain('#1011 from Buyer 11');
    expect(sent[0]!.html).toContain('#1012 from Buyer 12');
    expect(sent[0]!.html).not.toContain('#1010 from');
    expect(sent[0]!.html).toContain('https://app.example.com/projects/p1/store/orders');
    expect(sent[0]!.html).not.toContain('—');
  });
});
