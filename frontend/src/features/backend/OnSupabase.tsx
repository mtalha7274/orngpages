import { integrationPath } from '@/features/integrations/paths';
import { type ConnectedBackend, supabaseDashboardUrl } from '@repo/shared/backend';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { backendQuery } from './api';
import { SupabaseMark } from './SupabaseMark';

/** The project's Supabase; null while it loads and for the built-in database. */
export function useSupabase(projectId: string): ConnectedBackend | null {
  return useQuery(backendQuery(projectId)).data?.backend ?? null;
}

const HOMES = {
  database: {
    title: 'Your data is on your Supabase',
    description: 'Your app’s tables are there, in the Table Editor.',
    path: '/editor',
  },
  users: {
    title: 'Accounts are on your Supabase',
    description: 'Everyone who signs in to your app is listed there, under Authentication.',
    path: '/auth/users',
  },
  files: {
    title: 'Files are on your Supabase',
    description: 'What people upload in your app is kept there, under Storage.',
    // Supabase answers /storage/buckets with a permanent redirect here (checked 2026-12-22).
    path: '/storage/files',
  },
} as const;

/** EXTERNAL-BACKEND-PLAN EB6.5: in place of a page about our own accounts or files. */
export function OnSupabase({
  projectId,
  backend,
  what,
}: {
  projectId: string;
  backend: ConnectedBackend;
  what: keyof typeof HOMES;
}) {
  const home = HOMES[what];
  return (
    <PanelEmpty
      capability={what}
      title={home.title}
      description={home.description}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild size="sm">
            <a href={supabaseDashboardUrl(backend.ref, home.path)} target="_blank" rel="noreferrer">
              Open Supabase
              <ArrowUpRight aria-hidden />
            </a>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to={integrationPath(projectId, 'supabase')}>Connection</Link>
          </Button>
        </div>
      }
    />
  );
}

/** EB6.5: above our own database, on a project whose app keeps its data on Supabase. */
export function SupabaseDataNote({ projectId }: { projectId: string }) {
  const backend = useSupabase(projectId);
  if (!backend) return null;
  return (
    <p
      role="note"
      className="mx-4 mt-3 flex animate-rise items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[13px] @lg:mx-6"
    >
      <SupabaseMark className="mt-0.5 size-3.5" />
      <span className="text-pretty">
        What visitors save in your app is on{' '}
        <a
          href={supabaseDashboardUrl(backend.ref, '/editor')}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline underline-offset-2"
        >
          your Supabase
        </a>
        . Here are only the lists you edit yourself, like a menu or a team.
      </span>
    </p>
  );
}
