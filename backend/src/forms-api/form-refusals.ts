/** CODE-EXPORT-PLAN CE4.6: why an exported form's post can't be accepted. Sent back as `?form_error=<reason>`. */
export type FormRefusal = 'SITE_DELETED' | 'SITE_SUSPENDED' | 'LIVE_LIMIT';

const REASONS: Record<FormRefusal, string> = {
  SITE_DELETED: 'the project was deleted. Restore it to keep getting messages.',
  SITE_SUSPENDED: 'the project is suspended.',
  LIVE_LIMIT:
    'your plan has no live project left for it. Take another project offline, or choose a plan.',
};

/** "Your form on www.example.com is being turned away: …", for the bell and the email. */
export function formRefusedText(payload: Record<string, unknown>): string {
  const host = typeof payload.host === 'string' ? payload.host : 'another site';
  const reason = REASONS[payload.reason as FormRefusal] ?? 'it can no longer take messages.';
  return `Your form on ${host} is being turned away: ${reason}`;
}
