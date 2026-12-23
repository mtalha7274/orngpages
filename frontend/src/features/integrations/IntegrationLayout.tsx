import { ChevronLeft } from 'lucide-react';
import { Link, Outlet } from 'react-router';
import { useProject } from '@/features/projects/use-project';
import { integrationsPath } from './paths';

/** One integration's page, with the way back to the list above it. */
export function IntegrationLayout() {
  const project = useProject();
  return (
    <div className="@container flex min-w-0 flex-col motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0">
      <Link
        to={integrationsPath(project.id)}
        className="mx-5 mt-4 inline-flex pressable items-center gap-1 self-start rounded-lg py-1 pr-2.5 pl-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground @lg:mx-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Integrations
      </Link>
      <div className="flex min-w-0 flex-1 flex-col">
        <Outlet />
      </div>
    </div>
  );
}
