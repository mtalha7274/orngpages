import type { Project } from '@repo/shared';
import { AppWindow, Globe } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A project's icon in lists, by what it is: an app with visitor accounts, or a website (the store is gone,
 * STORE-REMOVAL-PLAN SX2). Line icons with a
 * quiet tint per kind, so the list tells them apart without getting loud.
 */
export function ProjectIcon({ project, className }: { project: Project; className?: string }) {
  const capabilities = project.capabilities ?? [];
  const [Icon, tint] = capabilities.includes('users')
    ? [AppWindow, 'text-violet-600/85 dark:text-violet-400/80']
    : [Globe, 'text-sky-600/85 dark:text-sky-400/80'];
  return <Icon aria-hidden className={cn('size-4 shrink-0', tint, className)} />;
}
