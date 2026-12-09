import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import type { ProjectChatbot } from '@repo/shared/assistant';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ExternalLink, Loader2, Plus } from 'lucide-react';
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
import { reloadPreview } from '@/features/preview/reload-preview';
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
  empty: `Nothing in its memory yet. Publish your project, or add notes in ${ASSISTANT_PRODUCT_NAME}.`,
  off: `It can’t answer on this ${ASSISTANT_PRODUCT_NAME} account right now.`,
};

const RISE = 'animate-rise motion-reduce:animate-none';

function failed(error: unknown, fallback: string) {
  toast.error(isApiError(error) ? error.message : fallback);
}

/**
 * ORNGBOT-CONNECT-PLAN OC2.4: the project's Chatbot. The owner connects their own OrngBot account by signing in there
 * and approving (OC0.1); tapping Chatbot in the capabilities opens this page on its Connect button. Once connected it
 * holds only the popup switch (OC0.3): the bot's memory, conversations, look and answers are managed in OrngBot.
 */
export function Component() {
  const project = useProject();
  const chatbot = useQuery(chatbotQuery(project.id));
  if (chatbot.isPending) return <FullPageSpinner />;
  if (chatbot.isError) {
    return <InlineError message="Chatbot didn’t load." onRetry={() => void chatbot.refetch()} />;
  }
  const state = chatbot.data;
  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      <h1 className="sr-only">Chatbot</h1>
      {!state.available && !state.connected ? (
        <PanelEmpty
          capability="chatbot"
          title="Chatbot isn’t set up on this server"
          description={`${ASSISTANT_PRODUCT_NAME} isn’t switched on here yet.`}
        />
      ) : !state.connected ? (
        <Connect />
      ) : state.status === 'suspended' ? (
        <Suspended />
      ) : state.status === 'key_invalid' || state.status === 'bot_gone' ? (
        <Reconnect state={state} />
      ) : state.status === 'pick_bot' || !state.botId ? (
        <PickBot state={state} />
      ) : (
        <Connected state={state} />
      )}
    </div>
  );
}

/** OC2.2: off to OrngBot's approval page; it comes back to `/connect/orngbot/callback`. */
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
      capability="chatbot"
      title={`Connect ${ASSISTANT_PRODUCT_NAME}`}
      description={
        <>
          A chat on your site that answers visitors from your pages and takes their details. Sign in
          to {ASSISTANT_PRODUCT_NAME} (or make a free account), choose what it may do, and it sets
          up a bot for your business. Its memory, conversations and look are managed in{' '}
          {ASSISTANT_PRODUCT_NAME}.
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

function Reconnect({ state }: { state: ProjectChatbot }) {
  return (
    <PanelEmpty
      capability="chatbot"
      title={state.status === 'bot_gone' ? 'The bot is gone' : 'Connect again'}
      description={
        state.status === 'bot_gone'
          ? `The bot this project used was deleted or moved in ${ASSISTANT_PRODUCT_NAME}. Connect again to choose another.`
          : `${ASSISTANT_PRODUCT_NAME} no longer accepts this connection (it was removed there). Connect again to bring the chat back.`
      }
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
      capability="chatbot"
      title={`Your ${ASSISTANT_PRODUCT_NAME} account is suspended`}
      description={`The chat is off your site while it is. It comes back by itself once ${ASSISTANT_PRODUCT_NAME} opens the account again.`}
      action={<DisconnectButton />}
    />
  );
}

/** OC2.3: the key reaches several bots, or none it may make: the owner picks one. */
function PickBot({ state }: { state: ProjectChatbot }) {
  const project = useProject();
  const queryClient = useQueryClient();
  const pick = useMutation({
    mutationFn: (botId: string | null) => pickChatbotBot(project.id, botId),
    onSuccess: (next) => {
      queryClient.setQueryData(chatbotKey(project.id), next);
      reloadPreview();
      toast(`${next.botName ?? 'The bot'} is on your site`);
    },
    onError: (error) => failed(error, 'That bot couldn’t be used. Try again.'),
  });
  const none = state.bots.length === 0;
  return (
    <div className={cn('flex flex-col', RISE)}>
      <SettingsGroup
        id="chatbot-pick"
        title="Choose the bot"
        description={
          none && !state.canMakeBots
            ? `The connection can’t reach any bot. Connect again and allow a bot, or let it make one.`
            : `Which ${ASSISTANT_PRODUCT_NAME} bot answers on this site.`
        }
      >
        <ul className="flex flex-col">
          {state.bots.map((bot) => (
            <li key={bot.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0 truncate text-[13px] font-medium">{bot.name}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pick.isPending}
                onClick={() => pick.mutate(bot.id)}
              >
                {pick.isPending && pick.variables === bot.id && (
                  <Loader2 aria-hidden className="animate-spin" />
                )}
                Use this bot
              </Button>
            </li>
          ))}
          {state.canMakeBots && (
            <li className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[13px] text-muted-foreground">
                A new bot for {project.name}
              </span>
              <Button
                type="button"
                size="sm"
                disabled={pick.isPending}
                onClick={() => pick.mutate(null)}
              >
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
  const save = useMutation({
    mutationFn: (showPopup: boolean) => updateChatbot(project.id, { showPopup }),
    onSuccess: (next) => {
      queryClient.setQueryData(chatbotKey(project.id), next);
      reloadPreview();
    },
    onError: (error) => failed(error, 'That didn’t save. Try again.'),
  });
  const live = project.status === 'PUBLISHED';
  const problem = state.botStatus ? NOT_ANSWERING[state.botStatus] : undefined;
  const status = !live
    ? 'It starts answering once your project is published. Try it in the preview now.'
    : state.showPopup
      ? 'Answering visitors on your live site.'
      : 'The chat is hidden on your site.';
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
          <Button type="button" size="sm" variant="outline" asChild>
            <a href={state.openUrl} target="_blank" rel="noopener noreferrer">
              Open in {ASSISTANT_PRODUCT_NAME} <ExternalLink aria-hidden />
            </a>
          </Button>
        </div>
        {/* The bot's own trouble (credits, a cap): fixed in OrngBot, so it shows here with the link above. */}
        <div
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none',
            problem ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          )}
        >
          <div className="overflow-hidden">
            <p className="flex items-start gap-2 px-4 py-3 text-[13px] text-pretty text-muted-foreground">
              <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              {problem}
            </p>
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
