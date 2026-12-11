import { Link } from 'react-router';
import { buttonVariants } from '@/components/ui/button';

/** TEAMS-PLAN TM8.4 (§10): a shared project while the owner's plan has no team. Kept as it was for when it's back. */
export function TeamPaused({ ownerName }: { ownerName: string | null }) {
  const owner = ownerName ?? 'The owner';
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 text-center transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0">
      <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
        This project is paused for you
      </h1>
      <p className="mt-2 max-w-md text-muted-foreground">
        {owner}’s plan doesn’t include a team right now, so you can’t open it. You’re still on the
        team: once {ownerName ?? 'they'} choose{ownerName ? 's' : ''} a paid plan, it opens again as
        it was.
      </p>
      <Link to="/" className={buttonVariants({ className: 'mt-6' })}>
        Go to my projects
      </Link>
    </main>
  );
}
