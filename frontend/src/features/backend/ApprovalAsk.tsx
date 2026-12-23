import { integrationPath } from '@/features/integrations/paths';
import { ShieldQuestion } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

/**
 * EXTERNAL-BACKEND-PLAN EB4.3: at the bottom of the log while a change to the owner's Supabase waits for them. The
 * yes itself is given on the Supabase page, beside the exact change.
 */
export function ApprovalAsk({ projectId, title }: { projectId: string; title: string }) {
  return (
    <div className="mx-3 mb-3 flex animate-rise items-center gap-3 rounded-xl border border-foreground/[0.08] bg-card px-3 py-2.5 motion-reduce:animate-none">
      <ShieldQuestion aria-hidden className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 text-[13px]">
        <span className="block truncate font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">Waits for your yes</span>
      </p>
      <Button asChild size="sm">
        <Link to={integrationPath(projectId, 'supabase')}>Look at it</Link>
      </Button>
    </div>
  );
}
