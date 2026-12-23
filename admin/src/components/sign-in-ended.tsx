import { Button } from './ui';

/** Over everything until the page is loaded again, which is what brings the sign-in back. Never by itself: a form may
 * be half written. */
export function SignInEnded() {
  return (
    <div
      role="alert"
      className="border-line bg-panel fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3.5 text-sm shadow-elevated transition-[opacity,translate] duration-300 motion-reduce:transition-none starting:translate-y-2 starting:opacity-0"
    >
      <span>
        <strong className="font-semibold">Your sign-in expired.</strong> Nothing here loads or saves
        until you reload.
      </span>
      <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}
