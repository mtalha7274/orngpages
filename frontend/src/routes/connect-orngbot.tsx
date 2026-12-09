import { useEffect } from 'react';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { env } from '@/lib/env';

/**
 * ORNGBOT-AUTH-PLAN BS5.1: OrngBot has its own accounts and sign-in (BS0.1, BS0.2); OrngPages no longer signs people
 * in for it. Old links here (bookmarks, verify emails sent before the change) go to OrngBot's sign-in.
 */
export function Component() {
  useEffect(() => {
    window.location.replace(`${env.VITE_ASSISTANT_APP_URL.replace(/\/$/, '')}/login`);
  }, []);
  return <FullPageSpinner />;
}
