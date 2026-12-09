import type { SecretRequestData } from '@repo/shared/app';
import { Check, KeyRound, Lock } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * APP-INTENT-PLAN AD16: the AI asked for a key. The owner types it into a password field; it goes from here to
 * encrypted storage, never into the chat or to the AI. The chat only hears that it was saved. PRODUCT-REVIEW §2.7:
 * asked in the dock above the message field; `SecretRecord` is what stays in the conversation.
 */
export function SecretAsk({
  data,
  onSave,
  onSkip,
}: {
  data: SecretRequestData;
  /** Saves the value straight to encrypted storage; returns an error message, or null when it saved. */
  onSave: (value: string) => Promise<string | null>;
  onSkip: () => void;
}) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const problem = await onSave(value);
      if (problem) {
        setError(problem);
      } else {
        setValue('');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3 px-2 pt-1.5 pb-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (value && !saving) {
          void save();
        }
      }}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted">
          <KeyRound aria-hidden className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold">{data.name}</p>
          <p className="text-sm leading-snug text-muted-foreground">{data.description}</p>
        </div>
      </div>
      <Input
        type="password"
        aria-label={`Value of ${data.name}`}
        autoComplete="off"
        placeholder="Paste it here"
        className="font-mono"
        disabled={saving}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex items-center gap-2">
        <p className="flex flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <Lock aria-hidden className="size-3" /> Encrypted. The AI never sees it.
        </p>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onSkip}>
          Skip
        </Button>
        <Button type="submit" size="sm" disabled={saving || !value}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

/** What stays in the conversation: which key was asked for, and whether it was saved or skipped. */
export function SecretRecord({ data }: { data: SecretRequestData }) {
  return (
    <div className="flex w-full flex-col gap-1 px-1 text-sm">
      <p className="text-muted-foreground">
        The AI asked for <span className="font-mono">{data.name}</span>
      </p>
      {data.answer === 'saved' && (
        <p className="flex items-center gap-1.5 font-medium">
          <Check aria-hidden className="size-3.5 text-success" />
          Saved to Secrets
        </p>
      )}
      {data.answer === 'skipped' && (
        <p className="text-xs text-muted-foreground">
          Skipped. You can add it any time in Cloud → Secrets.
        </p>
      )}
    </div>
  );
}
