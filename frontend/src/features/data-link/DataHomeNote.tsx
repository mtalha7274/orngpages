import { useQuery } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { Link } from 'react-router';
import { dataHomeQuery } from './api';

/**
 * SHARED-DATA-PLAN SD6: on the Database and Users views of a project that uses another project's data, whose data it
 * is. Nothing for a project that uses its own (or while the answer loads).
 */
export function DataHomeNote({
  projectId,
  kind,
}: {
  projectId: string;
  kind: 'records' | 'accounts';
}) {
  const { data } = useQuery(dataHomeQuery(projectId));
  const home = data?.home;
  if (!home) return null;
  const section = kind === 'records' ? 'database' : 'users';
  return (
    <p
      role="note"
      className="mx-4 mt-3 flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[13px] @lg:mx-6"
    >
      <Link2 aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span>
        These are{' '}
        <Link
          to={`/projects/${home.id}/${section}`}
          className="font-medium underline underline-offset-2"
        >
          {home.name}
        </Link>
        's {kind}: this project uses its data. Changes here change them there too.
      </span>
    </p>
  );
}
