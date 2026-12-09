import type { InstallServiceId } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useSingleOwner } from '@/features/platform/api';
import { cn } from '@/lib/utils';
import { installKeysQuery } from './api';

/**
 * OPEN-SOURCE-PLAN OS2.2.3: whether a service's keys are set. Always true on the hosted product (its keys are in the
 * env); on a self-hosted install, from the Keys page's state, which updates the moment a key is saved. True while it
 * loads, so nothing flashes "off" on the way in.
 */
export function useServiceReady(service: InstallServiceId): boolean {
  const singleOwner = useSingleOwner();
  const keys = useQuery({ ...installKeysQuery(), enabled: singleOwner, staleTime: 30_000 });
  if (!singleOwner || !keys.data) return true;
  return keys.data.services.find((candidate) => candidate.id === service)?.ready ?? true;
}

/** A feature that's off until its key is set: why, and the way to the Keys page. */
export function KeyRequired({
  service,
  children,
  className,
}: {
  service: InstallServiceId;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-xl bg-warning-soft px-3.5 py-3 text-sm text-warning-soft-foreground',
        'transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none starting:translate-y-1 starting:opacity-0',
        className,
      )}
    >
      <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p className="flex-1 text-pretty">
        {children}{' '}
        <Link to={`/keys#${service}`} className="font-medium underline underline-offset-4">
          Set up the key
        </Link>
      </p>
    </div>
  );
}
