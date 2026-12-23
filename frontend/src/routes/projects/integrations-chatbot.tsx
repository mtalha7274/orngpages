import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import type { ChatbotBot, ProjectChatbot } from '@repo/shared/assistant';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeftRight, Check, ExternalLink, Loader2, Plus } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { formatRelativeTime } from '@/features/agent/format-time';
import { Switch } from '@/features/app/ProductSheet';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { refreshCapabilities } from '@/features/capabilities/api';
import {
  chatbotKey,
  chatbotQuery,
  disconnectChatbot,
  pickChatbotBot,
  startChatbotConnect,
  updateChatbot,
} from '@/features/chatbot/api';
import { ChatbotMark } from '@/features/chatbot/ChatbotMark';
import { BOT_STATUS_SHORT } from '@/features/chatbot/words';
import { reloadPreview } from '@/features/preview/reload-preview';
import { askOwner, can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/** Why the bot isn't answering, in OrngBot's words. */
const NOT_ANSWERING: Record<string, string> = {
  paused: `Paused in ${ASSISTANT_PRODUCT_NAME}: visitors see your greeting and can leave their details.`,
  out_of_credits: `Out of ${ASSISTANT_PRODUCT_NAME} credits: answers stop until you add credits there.`,
  plan_paused: `Paused: your ${ASSISTANT_PRODUCT_NAME} plan has more bots than it allows.`,
  daily_cap: 'It reached today’s spending cap and starts again tomorrow.',
  empty: `Nothing in its memory yet. Publish again to send it your pages, or add notes in ${ASSISTANT_PRODUCT_NAME}.`,
  off: `It can’t answer on this ${ASSISTANT_PRODUCT_NAME} account right now.`,
};

/** The connection may not read the site's pages, so only notes added in OrngBot fill its memory. */
const EMPTY_NO_PAGES = `Nothing in its memory yet. This connection doesn’t read your pages: add notes in ${ASSISTANT_PRODUCT_NAME}.`;

/** The connected bot's account has no OrngBot plan in force: it answers only in OrngBot's test chat. */
const NEEDS_PLAN = `No ${ASSISTANT_PRODUCT_NAME} plan yet, so it answers only in ${ASSISTANT_PRODUCT_NAME}’s test chat. Choose a plan there to answer on your site.`;

const RISE = 'animate-rise motion-reduce:animate-none';

/** A bot's line under its name in the picker: whether it answers, and where else it's used. */
function botNote(bot: ChatbotBot): string | null {
  const notes = [
    bot.needsPlan
      ? `Needs a ${ASSISTANT_PRODUCT_NAME} plan`
      : bot.status !== 'on'
        ? BOT_STATUS_SHORT[bot.status]
        : null,
    bot.alsoOn.length > 0 ? `Also on ${bot.alsoOn.join(', ')}` : null,
  ].filter((note): note is string => Boolean(note));
  return notes.length > 0 ? notes.join(' · ') : null;
}

function failed(error: unknown, fallback: string) {
  toast.error(isApiError(error) ? error.message : fallback);
}

/**
 * ORNGBOT-CONNECT-PLAN OC2.4: Integrations → the chatbot (a capability until 2026-12-23, EB6.17). The owner connects
 * their own OrngBot account by signing in there and approving (OC0.1). Once connected it
 * holds only the popup switch (OC0.3): the bot's memory, conversations, look and answers are managed in OrngBot.
 */
export function Component() {
  const project = useProject();
  const owner = can(project, 'owner');
  const chatbot = useQuery({ ...chatbotQuery(project.id), enabled: owner });
  if (!owner) {
    return (
      <PanelEmpty
        mark={<ChatbotMark className="size-7" />}
        title={ASSISTANT_PRODUCT_NAME}
        description={`Only ${askOwner(project)} can connect it to this project.`}
      />
    );
  }
  if (chatbot.isPending) return <FullPageSpinner />;
  if (chatbot.isError) {
    return (
      <InlineError
        message={`${ASSISTANT_PRODUCT_NAME} didn’t load.`}
        onRetry={() => void chatbot.refetch()}
      />
    );
  }
  const state = chatbot.data;
  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      <h1 className="sr-only">{ASSISTANT_PRODUCT_NAME}</h1>
      {!state.available && !state.connected ? (
        <PanelEmpty
          mark={<ChatbotMark className="size-7" />}
          title={`${ASSISTANT_PRODUCT_NAME} isn’t set up on this server`}
          description="It isn’t switched on here yet."
        />
      ) : !state.connected ? (
        <Connect />
      ) : state.status === 'suspended' ? (
        <Suspended />
      ) : state.status === 'key_invalid' ? (
        <Reconnect />
      ) : state.status === 'bot_gone' || state.status === 'pick_bot' || !state.botId ? (
        <PickBot state={state} />
      ) : (
        <Connected state={state} />
      )}
    </div>
  );
}

/** OC2.2: off to OrngBot's approval page; it comes back to `/connect/chatbot/callback`. */
function useStartConnect() {
  const project = useProject();
  return useMutation({
    mutationFn: () => startChatbotConnect(project.id),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => failed(error, `${ASSISTANT_PRODUCT_NAME} didn’t open. Try again.`),
  });
}

function ConnectButton({ label, outline }: { label: string; outline?: boolean }) {
  const start = useStartConnect();
  const { reset } = start;
  // Back from OrngBot, the browser may restore this page as it was left (busy): start fresh.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, [reset]);
  // Stays busy after success: the browser is leaving for OrngBot.
  const busy = start.isPending || start.isSuccess;
  return (
    <Button
      type="button"
      size="sm"
      variant={outline ? 'outline' : 'default'}
      disabled={busy}
      onClick={() => start.mutate()}
    >
      {busy && <Loader2 aria-hidden className="animate-spin" />}
      {busy ? `Opening ${ASSISTANT_PRODUCT_NAME}…` : label}
    </Button>
  );
}

function Connect() {
  return (
    <PanelEmpty
      mark={<ChatbotMark className="size-7" />}
      title={`Connect ${ASSISTANT_PRODUCT_NAME}`}
      description={
        <>
          A chat on your site that answers visitors from your pages and takes their details. Sign in
          to {ASSISTANT_PRODUCT_NAME} (or make an account) and choose what it may do. Then pick the
          bot for this site, or let it make one for your business. Its memory, conversations and
          look are managed in {ASSISTANT_PRODUCT_NAME}.
        </>
      }
      action={<ConnectButton label={`Connect ${ASSISTANT_PRODUCT_NAME}`} />}
    />
  );
}

function useDisconnect() {
  const project = useProject();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => disconnectChatbot(project.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: chatbotKey(project.id) });
      refreshCapabilities(queryClient, project.id);
      toast(`${ASSISTANT_PRODUCT_NAME} is disconnected`);
    },
    onError: (error) => failed(error, 'That didn’t disconnect. Try again.'),
  });
}

function DisconnectButton() {
  const disconnect = useDisconnect();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setConfirm(true)}>
        Disconnect
      </Button>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Disconnect ${ASSISTANT_PRODUCT_NAME}?`}
        description={`The chat leaves your site. The bot, its memory and conversations stay in your ${ASSISTANT_PRODUCT_NAME} account.`}
        confirmLabel="Disconnect"
        destructive
        onConfirm={() => disconnect.mutateAsync()}
      />
    </>
  );
}

/** The connection itself, as the last settings card: what else applies (`children`), then Disconnect. */
function ConnectionGroup({ children }: { children?: ReactNode }) {
  return (
    <SettingsGroup id="chatbot-connection" title="Connection">
      {children}
      <SettingRow
        label="Disconnect"
        layout="beside"
        description={`The chat leaves your site. The bot, its memory and conversations stay in your ${ASSISTANT_PRODUCT_NAME} account.`}
      >
        <DisconnectButton />
      </SettingRow>
    </SettingsGroup>
  );
}

function Reconnect() {
  return (
    <PanelEmpty
      mark={<ChatbotMark className="size-7" />}
      title="Connect again"
      description={`${ASSISTANT_PRODUCT_NAME} no longer accepts this connection (it was removed there). Connect again to bring the chat back.`}
      action={
        <div className="flex items-center gap-2">
          <ConnectButton label="Connect again" />
          <DisconnectButton />
        </div>
      }
    />
  );
}

/** OC2.12: OrngBot stopped the account. Nothing to reconnect: it comes back with the account, or the owner lets go. */
function Suspended() {
  return (
    <PanelEmpty
      mark={<ChatbotMark className="size-7" />}
      title={`Your ${ASSISTANT_PRODUCT_NAME} account is suspended`}
      description={`The chat is off your site while it is. It comes back by itself once ${ASSISTANT_PRODUCT_NAME} opens the account again.`}
      action={<DisconnectButton />}
    />
  );
}

/** OC2.3, OC2.13: the bot for this site, first or in place of another. */
function usePickBot() {
  const project = useProject();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (botId: string | null) => pickChatbotBot(project.id, botId),
    onSuccess: (next) => {
      queryClient.setQueryData(chatbotKey(project.id), next);
      reloadPreview();
      toast(`${next.botName ?? 'The bot'} is on your site`);
    },
    onError: (error) => failed(error, 'That bot couldn’t be used. Try again.'),
  });
}

/** The bots to choose from, each with whether it answers and where else it's used, then "Make a new bot". */
function BotChoices({
  bots,
  canMakeBots,
  pick,
  onPicked,
}: {
  bots: ChatbotBot[];
  canMakeBots: boolean;
  pick: ReturnType<typeof usePickBot>;
  onPicked?: () => void;
}) {
  const choose = (botId: string | null) => pick.mutate(botId, { onSuccess: onPicked });
  const project = useProject();
  return (
    <ul className="flex flex-col">
      {bots.map((bot) => {
        const note = botNote(bot);
        return (
          <li key={bot.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium">{bot.name}</p>
              {note && <p className="truncate text-xs text-muted-foreground">{note}</p>}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pick.isPending}
              onClick={() => choose(bot.id)}
            >
              {pick.isPending && pick.variables === bot.id && (
                <Loader2 aria-hidden className="animate-spin" />
              )}
              Use this bot
            </Button>
          </li>
        );
      })}
      {canMakeBots && (
        <li className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="text-[13px] text-muted-foreground">A new bot for {project.name}</span>
          <Button type="button" size="sm" disabled={pick.isPending} onClick={() => choose(null)}>
            {pick.isPending && pick.variables === null ? (
              <Loader2 aria-hidden className="animate-spin" />
            ) : (
              <Plus aria-hidden />
            )}
            Make a new bot
          </Button>
        </li>
      )}
    </ul>
  );
}

/** OC2.3: no bot yet (the key reaches several, or none it may make), or the one before is gone: the owner picks. */
function PickBot({ state }: { state: ProjectChatbot }) {
  const pick = usePickBot();
  const none = state.bots.length === 0;
  const gone = state.status === 'bot_gone';
  const description =
    state.status === 'error'
      ? (state.lastError ?? `${ASSISTANT_PRODUCT_NAME} didn’t answer. Try again in a minute.`)
      : none && !state.canMakeBots
        ? `The connection can’t reach any bot. Connect again and allow a bot, or let it make one.`
        : gone
          ? `The bot this project used was deleted or moved in ${ASSISTANT_PRODUCT_NAME}. Choose another for this site.`
          : `Which ${ASSISTANT_PRODUCT_NAME} bot answers on this site.`;
  return (
    <div className={cn('flex flex-col', RISE)}>
      <SettingsGroup id="chatbot-pick" title="Choose the bot" description={description}>
        <BotChoices bots={state.bots} canMakeBots={state.canMakeBots} pick={pick} />
      </SettingsGroup>
      <ConnectionGroup>
        {none && !state.canMakeBots && (
          <SettingRow
            label="Connect again"
            layout="beside"
            description={`Choose again on ${ASSISTANT_PRODUCT_NAME}: a bot it may use, or let it make one.`}
          >
            <ConnectButton label="Connect again" outline />
          </SettingRow>
        )}
      </ConnectionGroup>
    </div>
  );
}

const SCOPE_LINES = [
  { scope: 'memory', on: 'Learns your published pages', off: 'Doesn’t read your pages' },
  {
    scope: 'conversations',
    on: 'Sends visitors’ details to Leads',
    off: `Visitors’ details stay in ${ASSISTANT_PRODUCT_NAME}`,
  },
] as const;

function Connected({ state }: { state: ProjectChatbot }) {
  const project = useProject();
  const queryClient = useQueryClient();
  const pick = usePickBot();
  const [switching, setSwitching] = useState(false);
  const others = state.bots.filter((bot) => bot.id !== state.botId);
  const canSwitch = others.length > 0 || state.canMakeBots;
  const save = useMutation({
    mutationFn: (showPopup: boolean) => updateChatbot(project.id, { showPopup }),
    onSuccess: (next) => {
      queryClient.setQueryData(chatbotKey(project.id), next);
      reloadPreview();
    },
    onError: (error) => failed(error, 'That didn’t save. Try again.'),
  });
  const live = project.status === 'PUBLISHED';
  // The pages are on their way (a publish, a pick or a switch just now): "nothing in its memory" isn't true for long.
  const learning = state.learning && (state.botStatus === 'empty' || state.botStatus === null);
  const problem = state.needsPlan
    ? NEEDS_PLAN
    : learning
      ? undefined
      : state.botStatus === 'empty' && !state.scopes.includes('memory')
        ? EMPTY_NO_PAGES
        : state.botStatus
          ? NOT_ANSWERING[state.botStatus]
          : undefined;
  const status = !live
    ? 'It starts answering once your project is published. Try it in the preview now.'
    : !state.showPopup
      ? 'The chat is hidden on your site.'
      : problem
        ? 'The chat shows on your live site, but it isn’t answering yet.'
        : learning && state.botStatus === 'empty'
          ? 'It starts answering as soon as your pages are in its memory.'
          : 'Answering visitors on your live site.';
  return (
    <div className={cn('flex flex-col', RISE)}>
      <SettingsGroup id="chatbot-bot" title="Your bot">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium">{state.botName ?? 'Your bot'}</p>
            <p className="text-xs text-muted-foreground">
              Memory, conversations, look and answers live in {ASSISTANT_PRODUCT_NAME}.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {canSwitch && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-expanded={switching}
                aria-controls="chatbot-switch"
                onClick={() => setSwitching((open) => !open)}
              >
                <ArrowLeftRight aria-hidden />
                {switching ? 'Keep this bot' : 'Switch bot'}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" asChild>
              <a href={state.openUrl} target="_blank" rel="noopener noreferrer">
                Open in {ASSISTANT_PRODUCT_NAME} <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
        </div>
        {/* OC2.13: the other bots this connection reaches, folded open under the bot. */}
        <div
          id="chatbot-switch"
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none',
            switching && canSwitch ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          )}
          inert={!switching}
        >
          <div className="overflow-hidden">
            <p className="px-4 pt-3 text-xs text-muted-foreground">
              The chat on your site answers as the bot you choose. Your pages move to its memory.
            </p>
            <BotChoices
              bots={others}
              canMakeBots={state.canMakeBots}
              pick={pick}
              onPicked={() => setSwitching(false)}
            />
          </div>
        </div>
        {/* The site's pages on their way to its memory. */}
        <div
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none',
            learning ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          )}
          aria-hidden={!learning}
        >
          <div className="overflow-hidden">
            <output className="flex items-center gap-2 px-4 py-3 text-[13px] text-muted-foreground">
              <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin" />
              Adding your pages to its memory…
            </output>
          </div>
        </div>
        {/* The bot's own trouble (credits, a cap): fixed in OrngBot, so it shows here with the link above. */}
        <div
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none',
            problem ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          )}
        >
          <div className="overflow-hidden">
            <div className="flex items-start gap-2 px-4 py-3 text-[13px] text-pretty text-muted-foreground">
              <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              <p className="min-w-0 flex-1">{problem}</p>
              {state.needsPlan && (
                <Button type="button" size="sm" asChild>
                  <a href={state.plansUrl} target="_blank" rel="noopener noreferrer">
                    Choose a plan <ExternalLink aria-hidden />
                  </a>
                </Button>
              )}
            </div>
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup id="chatbot-site" title="On your site">
        <SettingRow label="Show the chat on your site" layout="beside" description={status}>
          <Switch
            label="Show the chat on your site"
            checked={state.showPopup}
            disabled={save.isPending}
            onChange={(showPopup) => save.mutate(showPopup)}
          />
        </SettingRow>
        <ul className="flex flex-col gap-1.5 px-4 py-3 text-[13px] text-muted-foreground">
          {SCOPE_LINES.map(({ scope, on, off }) => {
            const allowed = state.scopes.includes(scope);
            return (
              <li key={scope} className="flex items-center gap-2">
                <Check
                  aria-hidden
                  className={cn('size-3.5 shrink-0', allowed ? 'text-success' : 'opacity-0')}
                />
                {allowed ? on : off}
              </li>
            );
          })}
          {state.lastSyncAt && (
            <li className="pl-5.5 text-xs">
              Last learned your pages {formatRelativeTime(state.lastSyncAt)}
            </li>
          )}
          {state.status === 'error' && state.lastError && (
            <li className="flex items-start gap-2 text-xs">
              <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              {state.lastError}
            </li>
          )}
        </ul>
      </SettingsGroup>
      <ConnectionGroup>
        <SettingRow
          label="What it may do"
          layout="beside"
          description={`Choose again on ${ASSISTANT_PRODUCT_NAME}: learning your pages, sending leads, answering, making bots.`}
        >
          <ConnectButton label="Change" outline />
        </SettingRow>
      </ConnectionGroup>
    </div>
  );
}
