import { Loader2 } from 'lucide-react';
import { Link, Navigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { backendErrorMessage } from '@/features/backend/api';
import { pageAfter, useSupabaseTrip } from '@/features/backend/connect';
import { SupabaseMark } from '@/features/backend/SupabaseMark';

/**
 * EXTERNAL-BACKEND-PLAN EB2.1: where Supabase sends the browser back. The loader takes the answer and goes straight to
 * the page the owner left from (EB6.15); this shows only when that isn't known, or nothing came back.
 */
export function Component() {
  const { status, result, error } = useSupabaseTrip();
  if (result) return <Navigate to={pageAfter(result)} replace />;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="flex w-full max-w-md animate-rise flex-col items-center gap-5 text-center motion-reduce:animate-none">
        <SupabaseMark className="size-12" />
        {status === 'finishing' ? (
          <>
            <h1 className="text-2xl font-semibold">Connecting Supabase</h1>
            <Loader2
              aria-hidden
              className="size-6 text-muted-foreground motion-safe:animate-spin"
            />
          </>
        ) : (
          <>
            <p role="alert" className="text-lg font-medium text-balance">
              {status === 'failed'
                ? backendErrorMessage(error)
                : 'Nothing came back from Supabase. Connect again from your project’s Supabase page.'}
            </p>
            <Button asChild size="lg">
              <Link to="/projects">Back to your projects</Link>
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
