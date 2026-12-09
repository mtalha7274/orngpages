import type {
  Contact,
  ContactActivity,
  ContactDetail,
  ContactField,
  ContactStatus,
} from '@repo/shared/contacts';
import type { ContactActivityEntity, ContactEntity } from '../database/entities';

export function toContactResponse(entity: ContactEntity): Contact {
  return {
    id: entity.id,
    name: entity.name ?? '',
    email: entity.email,
    phone: entity.phone,
    status: entity.status,
    source: entity.source,
    origin: entity.origin ?? null,
    message: entity.message,
    fields: entity.fields ?? [],
    formKey: entity.formKey ?? null,
    notes: entity.notes || null,
    returning: entity.submissionCount > 1,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

function toActivity(entity: ContactActivityEntity): ContactActivity | null {
  const data = (entity.data ?? {}) as Record<string, unknown>;
  const at = entity.createdAt.toISOString();
  switch (entity.type) {
    case 'SUBMISSION':
    case 'CREATED':
      return {
        type: 'submission',
        message: typeof data.message === 'string' ? data.message : null,
        ...(Array.isArray(data.fields) ? { fields: data.fields as ContactField[] } : {}),
        at,
      };
    case 'STATUS_CHANGED':
      return {
        type: 'status-change',
        from: data.from as ContactStatus,
        to: data.to as ContactStatus,
        by: entity.actor === 'AI' ? 'AI' : 'OWNER',
        at,
      };
    case 'NOTE_ADDED':
      return {
        type: 'note',
        text: typeof data.text === 'string' ? data.text : '',
        by: entity.actor === 'AI' ? 'AI' : 'OWNER',
        at,
      };
    default:
      return null;
  }
}

export function toContactDetailResponse(
  contact: ContactEntity,
  activities: ContactActivityEntity[],
): ContactDetail {
  return {
    ...toContactResponse(contact),
    activity: activities
      .map((activity) => toActivity(activity))
      .filter((activity): activity is ContactActivity => activity !== null),
  };
}
