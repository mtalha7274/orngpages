import { PRODUCT_NAME } from '@repo/shared';
import { ArrowUp, Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { MarketingBrand } from '@/components/marketing/MarketingBrand';
import { MarketingShell } from '@/components/marketing/MarketingShell';
import { edition } from '@/edition/registry';

/** Sign-up, log-in and the other account screens: the form on the left, the product's one idea on the right. */
export function AuthLayout() {
  const { pathname } = useLocation();
  // OS1.3.7: our Terms, Privacy and Pricing links (hosted); a self-hosted install shows its name only.
  const FooterLinks = edition().marketing?.AuthFooterLinks;

  return (
    <MarketingShell>
      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="flex min-h-dvh flex-col px-5 py-5 sm:px-10 sm:py-7">
          <div className="flex items-center justify-between">
            <MarketingBrand />
            {/* OS1.3.7: without a marketing site, `/` is this login. */}
            {FooterLinks && (
              <Link
                to="/"
                className="text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                Back to home
              </Link>
            )}
          </div>
          <div className="flex flex-1 items-center justify-center py-12">
            <main key={pathname} className="w-full max-w-[25rem] animate-page">
              <Outlet />
            </main>
          </div>
          {FooterLinks ? (
            <FooterLinks />
          ) : (
            <p className="text-center text-[0.8125rem] text-muted-foreground lg:text-left">
              {PRODUCT_NAME}
            </p>
          )}
        </div>

        <Showcase />
      </div>
    </MarketingShell>
  );
}

const EXAMPLES = [
  'Florist in East Austin with same-day delivery',
  'Weekly pool cleaning in Scottsdale, free quotes',
  'Family bakery in Portland, open Wednesday to Sunday',
  'Mobile dog grooming across North Dallas',
];

/** Types each example, holds it, erases it and moves on (still, showing the first, under reduced motion). */
function useTyping(): string {
  const [animated] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [text, setText] = useState(animated ? '' : EXAMPLES[0]!);
  useEffect(() => {
    if (!animated) {
      return undefined;
    }
    let example = 0;
    let length = 0;
    let erasing = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const full = EXAMPLES[example]!;
      length += erasing ? -1 : 1;
      setText(full.slice(0, length));
      let delay = erasing ? 20 : 40 + Math.random() * 40;
      if (!erasing && length === full.length) {
        erasing = true;
        delay = 2000;
      } else if (erasing && length === 0) {
        erasing = false;
        example = (example + 1) % EXAMPLES.length;
        delay = 450;
      }
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, 600);
    return () => clearTimeout(timer);
  }, [animated]);
  return text;
}

/**
 * Decorative: a sunrise gradient drifting slowly, and in its middle the landing page's prompt box typing the kind of
 * sentence that becomes a site. One idea, nothing else.
 */
function Showcase() {
  return (
    <aside
      aria-hidden
      className="relative isolate m-3 hidden items-center justify-center overflow-hidden rounded-[1.75rem] bg-[#fbe9df] lg:flex"
    >
      <div className="absolute inset-0 -z-10">
        <span className="absolute -top-[20%] -left-[15%] size-[75%] rounded-full bg-(--sun-violet) opacity-80 blur-[90px] motion-safe:animate-drift" />
        <span className="absolute top-[25%] -right-[20%] size-[70%] rounded-full bg-(--sun-orange) opacity-70 blur-[90px] motion-safe:animate-[drift_22s_ease-in-out_infinite_reverse]" />
        <span className="absolute -bottom-[25%] left-[10%] size-[70%] rounded-full bg-(--sun-coral) opacity-60 blur-[100px] motion-safe:animate-[drift_26s_ease-in-out_infinite]" />
        {/* A fine grain keeps the gradient from banding and gives it a printed feel. */}
        <span className="[background-image:url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%22160%22><filter id=%22n%22><feTurbulence type=%22fractalNoise%22 baseFrequency=%220.9%22 numOctaves=%222%22/></filter><rect width=%22100%25%22 height=%22100%25%22 filter=%22url(%23n)%22/></svg>')] absolute inset-0 opacity-[0.18] mix-blend-overlay" />
      </div>

      <PromptLoop />
    </aside>
  );
}

/** The landing page's prompt box typing the kind of sentence that becomes a site (the AI chat on). */
function PromptLoop() {
  const typed = useTyping();
  return (
    <div className="w-full max-w-[34.5rem] animate-[rise_1s_var(--ease-spring)_0.15s_both] px-10">
      <div className="flex flex-col gap-3 rounded-[1.6rem] bg-card/90 p-3.5 shadow-[0_1px_2px_rgb(21_20_18/0.06),0_30px_70px_-30px_rgb(21_20_18/0.45)] ring-1 ring-white/60 backdrop-blur-xl">
        <p className="min-h-[3.25rem] px-2 pt-1.5 text-[1.0625rem] leading-relaxed">
          {typed}
          <span className="ml-px inline-block h-[1.1em] w-px translate-y-[0.2em] bg-foreground motion-safe:animate-[blink_1.1s_steps(1)_infinite]" />
        </p>
        <div className="flex items-center justify-between pl-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground/80">
            <Link2 className="size-3.5" />
            Or paste your existing website link
          </span>
          <span className="inline-flex size-10 items-center justify-center rounded-full bg-ink text-paper">
            <ArrowUp className="size-[1.125rem]" />
          </span>
        </div>
      </div>
    </div>
  );
}
