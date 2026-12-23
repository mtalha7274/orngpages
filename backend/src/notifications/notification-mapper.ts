import { BACKEND_ALERT_TITLES, type BackendAlert, backendAlertText } from '@repo/shared/backend';
import type { Notification, NotificationType } from '@repo/shared/contacts';
import type { DbNotificationType, NotificationEntity } from '../database/entities';
import { formRefusedText } from '../forms-api/form-refusals';

const TYPE_MAP: Record<DbNotificationType, NotificationType> = {
  NEW_LEAD: 'lead',
  DOMAIN_CONNECTED: 'domain',
  DOMAIN_BROKEN: 'domain',
  PUBLISH_FAILED: 'publish',
  PAYMENT_FAILED: 'billing',
  SUBSCRIPTION_LAPSED: 'billing',
  SUBSCRIPTION_ENDING_SOON: 'billing',
  LEAD_WAITING: 'lead',
  NEW_ORDER: 'order',
  FORM_REFUSED: 'lead',
  GITHUB_SYNC_FAILED: 'publish',
  BACKEND_ALERT: 'publish',
};

function titleAndBody(entity: NotificationEntity): { title: string; body: string; link: string } {
  const payload = (entity.payload ?? {}) as Record<string, unknown>;
  switch (entity.type) {
    case 'NEW_LEAD': {
      // A message from a site's contact form; the whole message is in the owner's email.
      const name = typeof payload.name === 'string' ? payload.name : 'Someone';
      const lead = typeof payload.contactId === 'string' ? `/${payload.contactId}` : '';
      return {
        title: 'New lead',
        body:
          typeof payload.message === 'string' && payload.message
            ? `${name}: ${payload.message.slice(0, 140)}`
            : `${name} got in touch.`,
        link: entity.projectId ? `/projects/${entity.projectId}/contacts${lead}` : '/',
      };
    }
    case 'DOMAIN_CONNECTED':
      return {
        title: 'Domain connected',
        body:
          typeof payload.hostname === 'string'
            ? `${payload.hostname} is live.`
            : 'Your domain is live.',
        link: entity.projectId ? `/projects/${entity.projectId}/domain` : '/',
      };
    case 'DOMAIN_BROKEN':
      return {
        title: 'Domain needs attention',
        body:
          typeof payload.hostname === 'string'
            ? `We can no longer verify ${payload.hostname}.`
            : "We can no longer verify your domain's DNS.",
        link: entity.projectId ? `/projects/${entity.projectId}/domain` : '/',
      };
    case 'PUBLISH_FAILED':
      return {
        title: 'Publish failed',
        body: "Something went wrong publishing your project. Your live project wasn't affected.",
        link: entity.projectId ? `/projects/${entity.projectId}` : '/',
      };
    case 'PAYMENT_FAILED':
      return {
        title: 'Payment failed',
        body: 'We couldn’t process your payment. Update your card to keep your project live.',
        link: '/billing',
      };
    case 'SUBSCRIPTION_LAPSED':
      return {
        title: 'Your plan has ended',
        body: 'Your newest live project stays online on Free. Any others are offline until you choose a plan again.',
        link: '/billing',
      };
    case 'SUBSCRIPTION_ENDING_SOON':
      return {
        title: 'Your plan ends soon',
        body: 'Your subscription is set to cancel. After that one project stays online on Free, without its custom domain.',
        link: '/billing',
      };
    case 'NEW_ORDER':
      return {
        title: `New order${typeof payload.number === 'number' ? ` #${payload.number}` : ''}`,
        body: `${typeof payload.name === 'string' ? payload.name : 'Someone'} ordered${typeof payload.total === 'string' ? ` ${payload.total}` : ''}.`,
        link:
          entity.projectId && typeof payload.orderId === 'string'
            ? `/projects/${entity.projectId}/store/orders?order=${payload.orderId}`
            : '/',
      };
    // CODE-EXPORT-PLAN CE4.6.
    case 'FORM_REFUSED':
      return {
        title: 'Your form is being turned away',
        body: formRefusedText(payload),
        link: entity.projectId ? `/projects/${entity.projectId}/settings#form-origins` : '/',
      };
    case 'GITHUB_SYNC_FAILED':
      return {
        title: 'GitHub sync stopped',
        body:
          typeof payload.message === 'string'
            ? payload.message
            : 'Changes are no longer reaching your GitHub repository.',
        link: entity.projectId ? `/projects/${entity.projectId}/code` : '/',
      };
    case 'BACKEND_ALERT': {
      const alert = payload as unknown as BackendAlert;
      return {
        title: BACKEND_ALERT_TITLES[alert.problem],
        body: alert.problem === 'open' ? (alert.lines[0] ?? '') : backendAlertText(alert),
        link: entity.projectId ? `/projects/${entity.projectId}/integrations/supabase` : '/',
      };
    }
    default:
      return { title: 'Update', body: '', link: '/' };
  }
}

export function toNotificationResponse(
  entity: NotificationEntity,
  siteName: string | null = null,
): Notification {
  const { title, body, link } = titleAndBody(entity);
  return {
    id: entity.id,
    type: TYPE_MAP[entity.type],
    title,
    body,
    link,
    siteName,
    read: entity.readAt !== null,
    createdAt: entity.createdAt.toISOString(),
  };
}
