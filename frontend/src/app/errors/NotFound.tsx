import { Link } from 'react-router';
import { buttonVariants } from '@/components/ui/button';

export function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <p className="text-sm font-medium text-primary">404</p>
      <h1 tabIndex={-1} className="mt-2 text-2xl font-semibold tracking-tight outline-none">
        We couldn't find that page
      </h1>
      <p className="mt-2 max-w-md text-muted-foreground">
        It may have moved, or the link might be wrong.
      </p>
      <Link to="/" className={buttonVariants({ className: 'mt-6' })}>
        Go to my project
      </Link>
    </main>
  );
}
