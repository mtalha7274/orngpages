import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { aiKey, aiQuery, createAiKey } from '@/features/ai/api';
import { toast } from '@/lib/toast';

interface AiKeyCardProps {
  name: string;
  monthlyCapCredits: number | null;
  /** When the agent offered it: a key of this name made since then means the card was used. */
  requestedAt: string;
}

/**
 * AI-KEYS-PLAN AK8.4: a secret AI key the owner asked the agent for. Create makes it from the owner's own click and
 * shows it once, here only; the chat and the model never hold it.
 */
export function AiKeyCard({ name, monthlyCapCredits, requestedAt }: AiKeyCardProps) {
  const { projectId = '' } = useParams();
  const queryClient = useQueryClient();
  const state = useQuery({ ...aiQuery(projectId), enabled: Boolean(projectId) });
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const made = state.data?.keys.find(
    (key) => key.kind === 'secret' && key.name === name && key.createdAt >= requestedAt,
  );

  const create = async () => {
    setBusy(true);
    try {
      const created = await createAiKey(projectId, { name, monthlyCapCredits });
      setSecret(created.secret);
      void queryClient.invalidateQueries({ queryKey: aiKey(projectId) });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "We couldn't make the key. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error('Copy didn’t work. Select the key and copy it instead.');
    }
  };

  return (
    <div className="flex w-full max-w-sm animate-rise flex-col gap-3 rounded-2xl bg-card p-3.5 ring-1 ring-border">
      <div className="flex items-center gap-3">
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-mist text-slate">
          <KeyRound aria-hidden className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-muted-foreground">AI key</span>
          <span className="block truncate text-[13px] font-medium">{name}</span>
        </span>
        {!secret && !made ? (
          <Button size="sm" onClick={() => void create()} disabled={busy || !projectId}>
            {busy ? <LoaderCircle aria-hidden className="size-3.5 animate-spin" /> : null}
            Create
          </Button>
        ) : null}
      </div>
      {secret ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs select-all">{secret}</code>
            <button
              type="button"
              onClick={() => void copy()}
              className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
              aria-label="Copy key"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            Copy it now: you won’t see it again. It works with any OpenAI SDK
            {state.data ? (
              <>
                {' '}
                at <code className="font-mono">{state.data.baseUrl}</code> with model{' '}
                <code className="font-mono">default</code>
              </>
            ) : null}
            . Use it from a server, never in a browser.
          </p>
        </div>
      ) : made ? (
        <p className="text-xs text-muted-foreground">
          Made ({made.prefix}…).{' '}
          <Link to={`/projects/${projectId}/ai`} className="underline underline-offset-2">
            Manage it in AI
          </Link>
          .
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          For your other tools, paid from your credits
          {monthlyCapCredits ? `, at most ${monthlyCapCredits} credits a month` : ''}. Shown once
          when you create it.
        </p>
      )}
    </div>
  );
}
