import { useQuery } from '@tanstack/react-query';
import { Code2 } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { codeVersionsQuery } from '@/features/code/api';
import { codeChangesHref, firstChangedFile } from '../../code-link';

/** CODE-EXPORT-PLAN CE1.14: a finished run's link to the code it changed, in the Code view with its changes shown.
 * Nothing for a run that changed no code. */
export function SeeTheCode({ changeSetIds }: { changeSetIds: string[] }) {
  const { projectId = '' } = useParams();
  const versions = useQuery({
    ...codeVersionsQuery(projectId),
    enabled: projectId !== '' && changeSetIds.length > 0,
  });
  const path = firstChangedFile(changeSetIds, versions.data?.items ?? []);
  if (!path) {
    return null;
  }
  return (
    <Link
      to={codeChangesHref(projectId, path)}
      className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
    >
      <Code2 aria-hidden className="size-3.5" />
      See the code
    </Link>
  );
}
