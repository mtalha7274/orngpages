import { ChevronLeft } from 'lucide-react';
import { Link } from 'react-router';

/** Above a table opened from Cloud → Database: the way back to the list of tables. */
export function BackToDatabase({ projectId }: { projectId: string }) {
  return (
    <Link
      to={`/projects/${projectId}/database`}
      className="-ml-0.5 flex w-fit items-center gap-0.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ChevronLeft aria-hidden className="size-4" /> Database
    </Link>
  );
}
