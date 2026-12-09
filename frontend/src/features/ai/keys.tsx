import type { AiKeyDto, CreatedAiKey } from '@repo/shared/app';
import { formatCredits, MICROS_PER_CREDIT } from '@repo/shared/plans';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CopyButton } from '@/components/common/CopyButton';
import { HelpTip } from '@/components/common/HelpTip';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { SETTING_FIELD, SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatRelativeTime } from '@/features/agent/format-time';
import { aiKey, createAiKey, revokeAiKey, updateAiKey } from '@/features/ai/api';
import { Switch } from '@/features/app/ProductSheet';
import { useProject } from '@/features/projects/use-project';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/**
 * AI-KEYS-PLAN AK7: one key opened from the AI tab (its month, limit, pause, revoke and how to use it), and the
 * dialogs for making a key and setting its limit. The tab's list shows only each key's name and state.
 */

export const credits = (value: number) => formatCredits(Math.round(value * MICROS_PER_CREDIT));
export const errorText = (error: unknown) =>
  isApiError(error) ? error.message : 'That didn’t work. Try again.';

/** Saves a key change, then reloads the tab. */
export function useKeyUpdate() {
  const project = useProject();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Parameters<typeof updateAiKey>[2] }) =>
      updateAiKey(project.id, id, patch),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: aiKey(project.id) }),
    onError: (error) => toast.error(errorText(error)),
  });
}

export const keyName = (key: AiKeyDto) => (key.kind === 'site' ? 'This site (built in)' : key.name);

/** The way back to the tab's lists, above an opened key or task. */
export function BackToAi({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="-ml-0.5 flex w-fit items-center gap-0.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ChevronLeft aria-hidden className="size-4" /> AI
    </button>
  );
}

/** The title block of an opened key or task, lined up with the groups below it. */
export function DetailHeader({
  onBack,
  title,
  badge,
  subtitle,
}: {
  onBack: () => void;
  title: string;
  badge?: string;
  subtitle?: string;
}) {
  return (
    <div className="flex flex-col gap-1 px-9 pt-5 @lg:px-12">
      <BackToAi onBack={onBack} />
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="truncate text-lg font-semibold tracking-tight">{title}</h2>
        {badge && <StateBadge>{badge}</StateBadge>}
      </div>
      {subtitle && <p className="truncate font-mono text-xs text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

export function StateBadge({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded-full bg-foreground/[0.06] px-2 py-px text-[11px] font-medium text-muted-foreground">
      {children}
    </span>
  );
}

/** Two numbers side by side at the top of a card. */
export function Stats({ items }: { items: { label: string; value: string; help?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-px">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col gap-0.5 px-4 py-3.5">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {item.label}
            {item.help && <HelpTip label={item.label}>{item.help}</HelpTip>}
          </span>
          <span className="text-lg font-semibold tracking-tight tabular-nums">{item.value}</span>
        </div>
      ))}
    </div>
  );
}

/** One key, opened from the list: this month, its limit and pause, how to use it, and revoking it. */
export function KeyDetail({
  aiKey: key,
  baseUrl,
  onBack,
}: {
  aiKey: AiKeyDto;
  baseUrl: string;
  onBack: () => void;
}) {
  const project = useProject();
  const queryClient = useQueryClient();
  const update = useKeyUpdate();
  const [editingCap, setEditingCap] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const site = key.kind === 'site';
  const pauseLabel = site ? 'Pause AI on this site' : 'Pause this key';

  return (
    <div className="flex flex-col motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-right-2">
      <DetailHeader
        onBack={onBack}
        title={keyName(key)}
        badge={key.paused ? 'Paused' : undefined}
        subtitle={site ? undefined : `${key.prefix ?? ''}…`}
      />

      {/* Their own wrapper, so the first group sits close under the title. */}
      <div>
        <SettingsGroup id="ai-key-month" title="This month">
          <Stats
            items={[
              {
                label: 'Credits used',
                value:
                  key.monthlyCapCredits === null
                    ? credits(key.spentCredits)
                    : `${credits(key.spentCredits)} of ${credits(key.monthlyCapCredits)}`,
              },
              {
                label: 'Last used',
                value: key.lastUsedAt ? formatRelativeTime(key.lastUsedAt) : 'Never',
              },
            ]}
          />
        </SettingsGroup>

        <SettingsGroup id="ai-key-settings" title="Settings">
          <SettingRow
            label="Monthly limit"
            layout="beside"
            description="When the key has spent this many credits in a month, it stops until the next month."
          >
            <Button size="sm" variant="ghost" onClick={() => setEditingCap(true)}>
              {key.monthlyCapCredits === null
                ? 'No limit'
                : `${credits(key.monthlyCapCredits)} credits`}
            </Button>
          </SettingRow>
          <SettingRow
            label={pauseLabel}
            layout="beside"
            description={
              site
                ? 'Your site’s AI features say they’re unavailable and nothing is charged. Keys for other tools keep working.'
                : 'Anything using this key gets an error until you turn it back on.'
            }
          >
            <Switch
              label={pauseLabel}
              checked={key.paused}
              disabled={update.isPending}
              onChange={(paused) => update.mutate({ id: key.id, patch: { paused } })}
            />
          </SettingRow>
          {!site && (
            <SettingRow
              label="Revoke key"
              layout="beside"
              description="Anything using it stops working at once."
            >
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setRevoking(true)}
              >
                Revoke
              </Button>
            </SettingRow>
          )}
        </SettingsGroup>

        {!site && (
          <SettingsGroup id="ai-key-use" title="How to use it">
            <SettingRow
              label="Address"
              layout="stacked"
              description="Works with any tool that speaks OpenAI’s API: set this address and the model to “default”. Use the key from a server only, never in a browser or your site’s code."
            >
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  readOnly
                  value={baseUrl}
                  aria-label="Address"
                  className={cn(SETTING_FIELD, 'font-mono text-[13px]')}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <CopyButton value={baseUrl} label="Copy" />
              </div>
            </SettingRow>
            <Examples baseUrl={baseUrl} secret="$ORNGPAGES_AI_KEY" />
          </SettingsGroup>
        )}
      </div>

      <CapDialog
        open={editingCap}
        onOpenChange={setEditingCap}
        aiKey={key}
        saving={update.isPending}
        onSave={(monthlyCapCredits) =>
          update.mutate(
            { id: key.id, patch: { monthlyCapCredits } },
            {
              onSuccess: () => {
                setEditingCap(false);
                toast('Saved');
              },
            },
          )
        }
      />
      <ConfirmDialog
        open={revoking}
        onOpenChange={setRevoking}
        title={`Revoke ${key.name}?`}
        description="Anything using this key stops working at once. This can’t be undone."
        confirmLabel="Revoke"
        destructive
        onConfirm={async () => {
          try {
            await revokeAiKey(project.id, key.id);
          } catch (error) {
            toast.error(errorText(error));
            throw error;
          }
          onBack();
          void queryClient.invalidateQueries({ queryKey: aiKey(project.id) });
          toast('Key revoked');
        }}
      />
    </div>
  );
}

/** The curl and OpenAI library examples, folded until asked for. */
function Examples({
  baseUrl,
  secret,
  inline,
}: {
  baseUrl: string;
  secret: string;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const curl = [
    `curl ${baseUrl}/chat/completions \\`,
    `  -H "Authorization: Bearer ${secret}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"messages":[{"role":"user","content":"Hello"}]}'`,
  ].join('\n');
  const sdk = [
    `import OpenAI from 'openai';`,
    ``,
    `const ai = new OpenAI({ apiKey: process.env.ORNGPAGES_AI_KEY, baseURL: '${baseUrl}' });`,
    `const reply = await ai.chat.completions.create({`,
    `  model: 'default',`,
    `  messages: [{ role: 'user', content: 'Hello' }],`,
    `});`,
  ].join('\n');
  return (
    <div className={cn('flex flex-col', !inline && 'px-4 py-2')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          'flex w-fit items-center gap-1 rounded-md py-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground',
          !inline && '-ml-0.5',
        )}
      >
        {open ? 'Hide examples' : 'Show examples'}
        <ChevronDown
          aria-hidden
          className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')}
        />
      </button>
      <div
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex min-w-0 flex-col gap-3 pt-2 pb-2">
            <Snippet title="Try it" code={curl} />
            <Snippet title="With an OpenAI library" code={sdk} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Snippet({ title, code }: { title: string; code: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium">{title}</span>
        <CopyButton value={code} label="Copy" size="sm" variant="ghost" />
      </div>
      <pre className="overflow-x-auto rounded-xl bg-foreground/[0.04] px-3.5 py-3 font-mono text-xs leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

/** A monthly limit in credits; empty means none. The key stops for the rest of the month when it's reached. */
function CapDialog({
  open,
  onOpenChange,
  aiKey: key,
  saving,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  aiKey: AiKeyDto;
  saving: boolean;
  onSave: (cap: number | null) => void;
}) {
  const [value, setValue] = useState(key.monthlyCapCredits?.toString() ?? '');
  const parsed = value.trim() === '' ? null : Number(value);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed > 0);
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setValue(key.monthlyCapCredits?.toString() ?? '');
        onOpenChange(next);
      }}
      title="Monthly limit"
      description="Leave it empty for no limit."
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form={`cap-${key.id}`} disabled={!valid || saving}>
            Save
          </Button>
        </>
      }
    >
      <form
        id={`cap-${key.id}`}
        className="flex flex-col gap-1.5 px-4 md:px-0"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (valid) onSave(parsed);
        }}
      >
        <label htmlFor={`cap-input-${key.id}`} className="text-[13px] font-medium">
          Credits a month
        </label>
        <Input
          id={`cap-input-${key.id}`}
          inputMode="decimal"
          placeholder="No limit"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={!valid}
        />
        {!valid && <p className="text-xs text-destructive">Enter a number above 0.</p>}
      </form>
    </ResponsiveDialog>
  );
}

/** AK7.3: make a key, then show it once. How to use it is folded under it. Closing reloads the tab. */
export function NewKeyDialog({
  open,
  onOpenChange,
  baseUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseUrl: string;
}) {
  const project = useProject();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [cap, setCap] = useState('');
  const [created, setCreated] = useState<CreatedAiKey | null>(null);
  const capValue = cap.trim() === '' ? null : Number(cap);
  const capValid = capValue === null || (Number.isFinite(capValue) && capValue > 0);
  const create = useMutation({
    mutationFn: () => createAiKey(project.id, { name: name.trim(), monthlyCapCredits: capValue }),
    onSuccess: (result) => setCreated(result),
    onError: (error) => toast.error(errorText(error)),
  });

  const close = (next: boolean) => {
    if (next) return onOpenChange(true);
    if (create.isPending) return;
    onOpenChange(false);
    if (created) void queryClient.invalidateQueries({ queryKey: aiKey(project.id) });
    // Forget the key once the dialog is gone: it is never shown again.
    window.setTimeout(() => {
      setCreated(null);
      setName('');
      setCap('');
      create.reset();
    }, 200);
  };

  if (created) {
    return (
      <ResponsiveDialog
        open={open}
        onOpenChange={close}
        title={`${created.key.name} is ready`}
        description="Copy it now. You won’t see it again."
        className="md:max-w-xl"
        footer={
          <Button type="button" onClick={() => close(false)}>
            Done
          </Button>
        }
      >
        <div className="flex min-w-0 flex-col gap-2 px-4 md:px-0">
          <div className="flex min-w-0 items-center gap-2">
            <Input
              readOnly
              value={created.secret}
              aria-label="Your new key"
              className={cn(SETTING_FIELD, 'font-mono text-[13px]')}
              onFocus={(event) => event.currentTarget.select()}
            />
            <CopyButton value={created.secret} label="Copy" />
          </div>
          <Examples baseUrl={baseUrl} secret={created.secret} inline />
        </div>
      </ResponsiveDialog>
    );
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={close}
      title="New key"
      description="For a tool outside your site."
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="new-ai-key"
            disabled={!name.trim() || !capValid || create.isPending}
          >
            Create key
          </Button>
        </>
      }
    >
      <form
        id="new-ai-key"
        className="flex flex-col gap-4 px-4 md:px-0"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (name.trim() && capValid) create.mutate();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ai-key-name" className="text-[13px] font-medium">
            Name
          </label>
          <Input
            id="ai-key-name"
            placeholder="Zapier"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5">
            <label htmlFor="ai-key-cap" className="text-[13px] font-medium">
              Monthly limit in credits <span className="text-muted-foreground">(optional)</span>
            </label>
            <HelpTip label="Monthly limit">
              When the key has spent this many credits in a month, it stops until the next month.
            </HelpTip>
          </span>
          <Input
            id="ai-key-cap"
            inputMode="decimal"
            placeholder="No limit"
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            aria-invalid={!capValid}
          />
          {!capValid && <p className="text-xs text-destructive">Enter a number above 0.</p>}
        </div>
      </form>
    </ResponsiveDialog>
  );
}
