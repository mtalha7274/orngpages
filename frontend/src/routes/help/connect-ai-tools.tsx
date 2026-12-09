import { PRODUCT_NAME } from '@repo/shared';
import { type McpHost, MCP_HOSTS } from '@repo/shared/mcp';
import { Check, Info, Plus, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { MarketingBrand } from '@/components/marketing/MarketingBrand';
import { edition } from '@/edition/registry';
import { Accent, Container, MarketingShell } from '@/components/marketing/MarketingShell';
import { AppLogo } from '@/features/mcp/AppLogo';
import { CopyBlock, HostSteps, mcpUrl } from '@/features/mcp/HostSteps';
import { cn } from '@/lib/utils';

/** The three apps with a card first, ChatGPT leading (the one most owners use), then the apps developers use. */
const CARD_ORDER = ['chatgpt', 'claude', 'gemini'];
const CARDS = CARD_ORDER.map((id) => MCP_HOSTS.find((host) => host.id === id)!);
const OTHERS = MCP_HOSTS.filter((host) => host.group === 'other');

const CAN_DO = [
  'Build and change your pages, words, photos and look',
  'Check every change before it’s saved, and take screenshots',
  'Set up forms, sign-in, records and your other settings',
  'Publish when you tell it to',
];

const TROUBLE: { q: string; a: string }[] = [
  {
    q: 'The sign-in page didn’t open',
    a: 'Some apps show the sign-in link instead of opening it. In Claude Code, type /mcp to see it, then open it yourself.',
  },
  {
    q: 'It can’t find my project',
    a: 'Your AI only reaches the projects you picked when you signed in. Connect it again and pick this one too.',
  },
  {
    q: 'It says another app is working on the project',
    a: 'One app makes changes at a time. Wait a minute for the other one to stop, or press Take over in your dashboard.',
  },
  {
    q: 'A change was refused with problems listed',
    a: 'We check every change before it’s saved, so a broken one never reaches your site. Ask your AI to fix what the check says.',
  },
  {
    q: '“Not available for your account yet”',
    a: `Connecting your AI is being turned on account by account. Write to us and we’ll turn it on for you.`,
  },
];

/**
 * MCP-SERVER-PLAN 4.8, MCP-FIRST-PLAN MF9.3: how to connect your AI, in the public pages' look. Pick your app and see
 * only its steps (from `hosts.ts`, as the builder's connect cards), with what it needs first and where it works on
 * the phone. Then what it can do, and short answers when something doesn't work. No tool names.
 */
export function Component() {
  const url = mcpUrl();
  const [picked, setPicked] = useState<McpHost>(CARDS[0]!);
  // OS1.3.7: our marketing site's header and footer (hosted); self-hosted, the brand alone.
  const { Header, Footer } = edition().marketing ?? {};
  return (
    <MarketingShell>
      {Header ? (
        <Header />
      ) : (
        <header className="px-5 py-5 sm:px-8">
          <MarketingBrand />
        </header>
      )}
      <main className="flex-1">
        <Container className="max-w-[52rem] pt-14 pb-24 sm:pt-20">
          <h1 className="text-[2.5rem] leading-[1.05] text-balance sm:text-[3.25rem]">
            Connect your AI <Accent>to {PRODUCT_NAME}</Accent>
          </h1>
          <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted-foreground">
            It takes about a minute. Pick your app, follow its steps, and sign in. You choose which
            project it can work on.
          </p>

          <section aria-labelledby="pick" className="mt-12">
            <h2 id="pick" className="sr-only">
              Your app
            </h2>
            <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Your app">
              {CARDS.map((host) => (
                <HostTab
                  key={host.id}
                  host={host}
                  picked={picked.id === host.id}
                  onPick={setPicked}
                />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Or</span>
              {OTHERS.map((host) => (
                <button
                  key={host.id}
                  type="button"
                  role="tab"
                  aria-selected={picked.id === host.id}
                  onClick={() => setPicked(host)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors',
                    picked.id === host.id
                      ? 'bg-ink text-paper ring-ink'
                      : 'bg-card text-foreground ring-border hover:ring-foreground/30',
                  )}
                >
                  <AppLogo host={host} className="size-3.5" />
                  {host.name}
                </button>
              ))}
            </div>

            <div
              role="tabpanel"
              aria-label={`How to connect ${picked.name}`}
              className="mt-6 rounded-[1.75rem] bg-card p-6 shadow-soft ring-1 ring-border sm:p-9"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-xl bg-paper ring-1 ring-border">
                  <AppLogo host={picked} className="size-6" />
                </span>
                <div>
                  <h2 className="text-2xl leading-tight">{picked.name}</h2>
                  <p className="text-sm text-muted-foreground">{picked.tagline}</p>
                </div>
              </div>
              {picked.limits && (
                <p className="mt-5 flex gap-2.5 rounded-xl bg-[#fff6e8] p-3.5 text-sm leading-relaxed text-[#6b4a12] ring-1 ring-[#f3dcb4]">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {picked.limits}
                </p>
              )}
              <div className="mt-6 [&_li]:text-[0.9375rem]">
                <HostSteps host={picked} url={url} />
              </div>
              <p className="mt-6 border-t border-border pt-4 text-sm leading-relaxed text-muted-foreground">
                {picked.plans}
              </p>
              {picked.phone && (
                <p className="mt-2 flex gap-2 text-sm leading-relaxed text-muted-foreground">
                  <Smartphone aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {picked.phone}
                </p>
              )}
            </div>
          </section>

          <section aria-labelledby="address" className="mt-14">
            <h2 id="address" className="text-2xl">
              The address to paste
            </h2>
            <p className="mt-2 text-muted-foreground">
              The same for every app. Each app’s steps above already include it.
            </p>
            <div className="mt-3 max-w-lg">
              <CopyBlock text={url} label="Copy the address" />
            </div>
          </section>

          <section aria-labelledby="can-do" className="mt-14">
            <h2 id="can-do" className="text-2xl">
              What your AI can do
            </h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {CAN_DO.map((item) => (
                <li key={item} className="flex gap-2.5 leading-snug">
                  <Check
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-success"
                    strokeWidth={2.75}
                  />
                  {item}
                </li>
              ))}
            </ul>
            <p className="mt-5 text-muted-foreground">
              Building this way uses no {PRODUCT_NAME} credits. Every change shows up in your
              dashboard, and you can undo any of it.
            </p>
          </section>

          <section aria-labelledby="trouble" className="mt-14">
            <h2 id="trouble" className="text-2xl">
              If something doesn’t work
            </h2>
            <div className="mt-4 border-t border-border">
              {TROUBLE.map((item) => (
                <details key={item.q} className="group border-b border-border">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-4 font-medium outline-none focus-visible:ring-4 focus-visible:ring-ring/15 [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <Plus
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground transition-transform duration-500 ease-spring group-open:rotate-45"
                    />
                  </summary>
                  <p className="max-w-2xl pb-4 leading-relaxed text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </div>
            <p className="mt-6 text-muted-foreground">
              To disconnect an app, open{' '}
              <Link
                to="/account#connected-apps"
                className="text-foreground underline decoration-pebble underline-offset-4 hover:decoration-foreground"
              >
                Account, Connected apps
              </Link>{' '}
              and press Revoke. It loses access at once.
            </p>
          </section>
        </Container>
      </main>
      {Footer && <Footer />}
    </MarketingShell>
  );
}

/** One of the three big app choices. */
function HostTab({
  host,
  picked,
  onPick,
}: {
  host: McpHost;
  picked: boolean;
  onPick: (host: McpHost) => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={picked}
      onClick={() => onPick(host)}
      className={cn(
        'flex flex-col items-center gap-2 rounded-2xl px-3 py-4 text-sm font-medium ring-1 transition-[background-color,box-shadow] duration-300 sm:flex-row sm:justify-center',
        picked
          ? 'bg-card shadow-soft ring-2 ring-ink'
          : 'bg-card/60 ring-border hover:bg-card hover:ring-foreground/30',
      )}
    >
      <AppLogo host={host} className="size-5" />
      {host.name}
    </button>
  );
}
