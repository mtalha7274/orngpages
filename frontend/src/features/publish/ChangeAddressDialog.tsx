import { type Project, SlugSchema } from '@repo/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, LoaderCircle } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { queryKeys } from '@/lib/api/query-keys';
import { env } from '@/lib/env';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { checkSlugAvailability, updateSlug } from './api';

const CHECK_DEBOUNCE_MS = 350;

/**
 * 2026-12-08: the project's platform address (`name.<root domain>`), changed in a popup from the Publish popover and
 * from Settings → Domains. Whether the address is free is checked as it's typed. A live site changes at once, no
 * publish needed, and links to the old address forward to the new one for 30 days.
 */
export function ChangeAddressDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Pick<Project, 'id' | 'slug' | 'liveContentVersion'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The form mounts each time the popup opens, so it starts from the current address. */}
      <DialogContent>
        <AddressForm project={project} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AddressForm({
  project,
  onDone,
}: {
  project: Pick<Project, 'id' | 'slug' | 'liveContentVersion'>;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [slug, setSlug] = useState(project.slug);
  const [saving, setSaving] = useState(false);
  const live = project.liveContentVersion !== null;

  const debounced = useDebounced(slug, CHECK_DEBOUNCE_MS);
  const invalid =
    slug === '' ? null : (SlugSchema.safeParse(slug).error?.issues[0]?.message ?? null);
  const unchanged = slug === project.slug;
  const availability = useQuery({
    queryKey: ['slug-availability', project.id, debounced],
    queryFn: () => checkSlugAvailability(project.id, debounced),
    enabled: !invalid && !unchanged && debounced === slug && slug.length >= 3,
  });
  const checking =
    !invalid && !unchanged && slug !== '' && (debounced !== slug || availability.isFetching);
  const available = !checking && availability.data?.available === true && debounced === slug;
  const taken = !checking && availability.data?.available === false && debounced === slug;

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!available || saving) return;
    setSaving(true);
    try {
      await updateSlug(project.id, slug);
      await queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
      toast.success(
        live ? 'Address changed. The old one forwards here for 30 days.' : 'Address changed.',
      );
      onDone();
    } catch {
      toast.error("Couldn't save that address. It may have just been taken; try another.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Change address</DialogTitle>
        <DialogDescription>
          {live
            ? 'Your site moves to the new address at once. Links to the old one forward here for 30 days.'
            : 'Where your site lives when you publish it.'}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <label
          className={cn(
            'flex h-9 items-center rounded-full bg-foreground/[0.05] px-3.5 ring-1 ring-foreground/[0.06] transition-shadow focus-within:ring-foreground/25',
            (invalid || taken) && 'ring-destructive/60',
            available && 'ring-success/50',
          )}
        >
          <input
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the one field in the popup
            autoFocus
            value={slug}
            onChange={(event) =>
              setSlug(event.target.value.toLowerCase().replaceAll(/[^a-z0-9-]/g, ''))
            }
            placeholder="your-business"
            aria-label="New address"
            aria-invalid={Boolean(invalid || taken)}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <span className="shrink-0 text-sm text-muted-foreground">.{env.VITE_ROOT_DOMAIN}</span>
        </label>
        <div aria-live="polite" className="min-h-4 text-xs">
          {invalid ? (
            <p className="text-destructive">{invalid}</p>
          ) : unchanged ? (
            <p className="text-muted-foreground">This is your address now.</p>
          ) : checking ? (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <LoaderCircle
                aria-hidden
                className="size-3.5 animate-spin motion-reduce:animate-none"
              />
              Checking…
            </p>
          ) : available ? (
            <p className="flex items-center gap-1.5 text-success transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0">
              <Check aria-hidden className="size-3.5" />
              {slug}.{env.VITE_ROOT_DOMAIN} is available
            </p>
          ) : taken ? (
            <p className="text-destructive">
              That address is taken.
              {availability.data!.suggestions.length > 0 && (
                <>
                  {' '}
                  Try{' '}
                  {availability.data!.suggestions.map((suggestion, index) => (
                    <span key={suggestion}>
                      {index > 0 && ', '}
                      <button
                        type="button"
                        className="underline underline-offset-2"
                        onClick={() => setSlug(suggestion)}
                      >
                        {suggestion}
                      </button>
                    </span>
                  ))}
                  .
                </>
              )}
            </p>
          ) : availability.isError ? (
            <p className="text-destructive">Couldn't check that address. Try again.</p>
          ) : null}
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!available || saving}>
          {saving ? 'Saving…' : 'Save address'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
