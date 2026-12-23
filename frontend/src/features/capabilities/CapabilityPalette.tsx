import { integrationPath } from '@/features/integrations/paths';
import {
  BUILT_IN_BACKEND,
  CAPABILITIES,
  type CapabilityId,
  offeredCapabilities,
} from '@repo/shared/app';
import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, CornerDownLeft, Loader2, Search } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useBuilderChat } from '@/features/auth/hooks';
import { can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { SUPABASE_CAPABILITIES } from '@repo/shared/backend';
import { useSupabase } from '@/features/backend/OnSupabase';
import { useHasBackendPage } from '@/features/backend/use-backend-page';
import { capabilitiesQuery, useEnableCapability } from './api';
import { CAPABILITY_ICONS } from './capability-icons';
import { CAPABILITY_UI } from './capability-ui';

/** EB6.7: Supabase is an integration, not a capability; searching for what it does says so. */
const SUPABASE_WORDS = ['supabase', 'functions', 'server'];
const BUILT_IN_WORDS = SUPABASE_WORDS.concat(
  [...BUILT_IN_BACKEND].flatMap((id) => CAPABILITIES[id].keywords.concat(CAPABILITIES[id].label)),
);

function found(words: readonly string[], search: string): boolean {
  const query = search.trim().toLowerCase();
  return words.some((text) => text.toLowerCase().includes(query));
}

function matches(id: CapabilityId, search: string): boolean {
  const info = CAPABILITIES[id];
  return found([info.label, info.summary, ...info.keywords], search);
}

/**
 * CAPABILITIES-PLAN CB4: ⌘K in the project panel, like Spotlight. Type to find a capability, Enter turns it on (with
 * what it needs) or, when it's already on, opens its page.
 */
export function CapabilityPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const project = useProject();
  const navigate = useNavigate();
  const status = useQuery(capabilitiesQuery(project.id));
  const enable = useEnableCapability(project.id);
  const builderChat = useBuilderChat();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const enabled = useMemo(
    () => status.data?.enabled ?? project.capabilities ?? [],
    [status.data?.enabled, project.capabilities],
  );
  const available = status.data?.available;
  const supabase = useSupabase(project.id);
  // EXTERNAL-BACKEND-PLAN EB6.5: the owner's Supabase does these; their page says where.
  const onSupabase = (id: CapabilityId) =>
    supabase !== null && SUPABASE_CAPABILITIES.has(id) && !enabled.includes(id);
  // OFFER-PLAN OF1.12: retired capabilities (the store) only show for a project that already has them.
  const builtInOff = available !== undefined && !available.includes('database');
  const canConnect = useHasBackendPage(project.id);
  const items = useMemo(
    () =>
      offeredCapabilities(enabled).filter(
        (id) =>
          !(builtInOff && BUILT_IN_BACKEND.has(id) && !enabled.includes(id)) && matches(id, search),
      ),
    [enabled, search, builtInOff],
  );
  const onSupabaseTab =
    canConnect &&
    search.trim() !== '' &&
    found(builtInOff ? BUILT_IN_WORDS : SUPABASE_WORDS, search);
  // EB6.17: so is the chatbot, the owner's to connect.
  const onChatbotPage = can(project, 'owner') && search.trim() !== '' && matches('chatbot', search);
  const current = items[Math.min(active, items.length - 1)];

  const close = () => {
    onOpenChange(false);
    setSearch('');
    setActive(0);
  };
  const choose = (id: CapabilityId) => {
    const path = CAPABILITY_UI[id].path;
    if (enabled.includes(id) || onSupabase(id)) {
      close();
      if (path) void navigate(`/projects/${project.id}/${path}`);
      return;
    }
    if (available && !available.includes(id)) return;
    enable.mutate(id, {
      onSuccess: () => {
        toast(`${CAPABILITIES[id].label} is on`);
        close();
        if (path) void navigate(`/projects/${project.id}/${path}`);
      },
      onError: (error) =>
        toast.error(
          isApiError(error)
            ? error.message
            : `${CAPABILITIES[id].label} didn't turn on. Try again.`,
        ),
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (index + step + items.length) % Math.max(items.length, 1));
    } else if (event.key === 'Enter' && current) {
      event.preventDefault();
      choose(current);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="top-[18vh] max-w-[calc(100%-2rem)] translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl"
      >
        <DialogPrimitive.Title className="sr-only">Add a capability</DialogPrimitive.Title>
        <label className="flex items-center gap-3 border-b border-separator px-5">
          <Search aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={
              builtInOff
                ? 'Add a capability, like leads or AI…'
                : 'Add a capability, like a database or sign-in…'
            }
            aria-label="Search capabilities"
            aria-controls="capability-list"
            className="h-14 w-full min-w-0 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        <ul
          id="capability-list"
          aria-label="Capabilities"
          className="max-h-[min(24rem,55vh)] overflow-y-auto p-2"
        >
          {onSupabaseTab && (
            <li className="animate-rise px-3 py-3 text-[13px] text-pretty text-muted-foreground motion-reduce:animate-none">
              A database, sign-in, files and server code are on the{' '}
              <Link
                to={integrationPath(project.id, 'supabase')}
                onClick={close}
                className="text-foreground underline underline-offset-2"
              >
                Supabase page
              </Link>
              , under Integrations.
            </li>
          )}
          {onChatbotPage && (
            <li className="animate-rise px-3 py-3 text-[13px] text-pretty text-muted-foreground motion-reduce:animate-none">
              A chatbot that answers your visitors is on the{' '}
              <Link
                to={integrationPath(project.id, 'chatbot')}
                onClick={close}
                className="text-foreground underline underline-offset-2"
              >
                {ASSISTANT_PRODUCT_NAME} page
              </Link>
              , under Integrations.
            </li>
          )}
          {items.length === 0 && !onSupabaseTab && !onChatbotPage && (
            <li className="px-3 py-8 text-center text-[13px] text-muted-foreground">
              Nothing matches “{search.trim()}”.
              {builderChat && ' Ask the AI in the chat: it can tell you what’s possible.'}
            </li>
          )}
          {items.map((id, index) => {
            const info = CAPABILITIES[id];
            const on = enabled.includes(id);
            const unavailable = Boolean(
              available && !available.includes(id) && !on && !onSupabase(id),
            );
            const busy = enable.isPending && enable.variables === id;
            const selected = current === id;
            return (
              <li key={id}>
                <button
                  type="button"
                  id={`capability-${id}`}
                  aria-current={selected || undefined}
                  disabled={unavailable}
                  onMouseEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onClick={() => choose(id)}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 outline-none',
                    selected && 'bg-foreground/[0.06]',
                    unavailable && 'cursor-default opacity-50',
                  )}
                >
                  <span
                    className={cn(
                      // A glass tile (the buttons' glass) behind the colored icon; one that's off is fainter.
                      'grid size-9 shrink-0 place-items-center rounded-lg ring-1 transition-[background-color,box-shadow,opacity] duration-300',
                      on
                        ? 'bg-glass-button-hover shadow-glass-button ring-foreground/12'
                        : 'bg-foreground/[0.04] ring-foreground/[0.06] [&>img]:opacity-60',
                    )}
                  >
                    <img
                      src={CAPABILITY_ICONS[id]}
                      alt=""
                      aria-hidden
                      width={24}
                      height={24}
                      draggable={false}
                      className="size-6 select-none"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium">{info.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {unavailable
                        ? // AI (AK6.4) needs the server's switch, not anything on the account.
                          id === 'ai'
                          ? 'Not set up on this server yet.'
                          : 'Not available on this account yet.'
                        : onSupabase(id)
                          ? 'On your Supabase.'
                          : info.summary}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    {busy ? (
                      <Loader2 aria-hidden className="size-3.5 animate-spin" />
                    ) : on ? (
                      <>
                        <Check aria-hidden className="size-3.5 text-success" /> On
                      </>
                    ) : (
                      !unavailable &&
                      selected && (
                        <>
                          {onSupabase(id) ? 'Open' : 'Turn on'}{' '}
                          <CornerDownLeft aria-hidden className="size-3.5" />
                        </>
                      )
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="flex items-center gap-3 border-t border-separator px-5 py-2.5 text-[11px] whitespace-nowrap text-muted-foreground">
          <span>↑↓ move</span>
          <span>↵ turn on or open</span>
          <span>esc close</span>
          <span className="ml-auto hidden truncate sm:inline">
            The AI turns these on itself when a request needs them.
          </span>
        </p>
      </DialogContent>
    </Dialog>
  );
}
