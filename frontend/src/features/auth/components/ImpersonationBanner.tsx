import { useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { logout } from '../api';
import { useAuthStore } from '../auth-store';

function timeOf(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** ADMIN-PLAN A4.4: always on screen while our team is signed in as the owner. Billing and account changes are
 * blocked, and AI work done here isn't charged to the owner. */
export function ImpersonationBanner() {
  const impersonation = useAuthStore((state) => state.impersonation);
  const email = useAuthStore((state) => state.user?.email);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [exiting, setExiting] = useState(false);

  if (!impersonation) {
    return null;
  }

  const exit = async () => {
    setExiting(true);
    try {
      await logout();
    } finally {
      useAuthStore.getState().clearSession();
      queryClient.clear();
      window.close();
      // Still here: the tab wasn't opened by the dashboard, so it can't close itself.
      void navigate('/login', { replace: true });
    }
  };

  return (
    <output className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-warning px-4 py-2 text-center text-sm font-medium text-ink">
      <ShieldAlert aria-hidden className="size-4 shrink-0" />
      <span>
        Viewing as <strong>{email}</strong> for support
        {impersonation.reason ? ` (${impersonation.reason})` : ''}. Ends at{' '}
        {timeOf(impersonation.expiresAt)}. AI work here doesn’t use their credits; billing is
        locked.
      </span>
      <button
        type="button"
        onClick={() => void exit()}
        disabled={exiting}
        className="rounded-full bg-ink px-3 py-0.5 text-xs font-semibold text-paper hover:bg-ink/85 disabled:opacity-60"
      >
        {exiting ? 'Exiting…' : 'Exit'}
      </button>
    </output>
  );
}
