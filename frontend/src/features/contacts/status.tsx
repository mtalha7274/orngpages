import type { ContactStatus } from '@repo/shared/contacts';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';

export const CONTACT_STATUSES: readonly ContactStatus[] = ['NEW', 'CONTACTED', 'BOOKED', 'LOST'];

export const CONTACT_STATUS_LABEL: Record<ContactStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  BOOKED: 'Booked',
  LOST: 'Lost',
};

const CONTACT_STATUS_TONE: Record<ContactStatus, StatusTone> = {
  NEW: 'info',
  CONTACTED: 'neutral',
  BOOKED: 'success',
  LOST: 'danger',
};

/** One badge shared by the contacts list, drawer and chat cards, so status colors never drift apart (F10.4.6). */
export function ContactStatusBadge({
  status,
  className,
}: {
  status: ContactStatus;
  className?: string;
}) {
  return (
    <StatusPill tone={CONTACT_STATUS_TONE[status]} className={className}>
      {CONTACT_STATUS_LABEL[status]}
    </StatusPill>
  );
}
