import type { Contact, ContactStatus } from '@repo/shared/contacts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Search, Settings2, Table2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Outlet, useSearchParams } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { formatExactTime, formatRelativeTime } from '@/features/agent/format-time';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { PANEL_TAB_ROW, panelTabClass } from '@/features/builder/panel-tabs';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { contactFormsQuery, contactsQuery } from '@/features/contacts/api';
import { ContactDrawer } from '@/features/contacts/ContactDrawer';
import { FormSettings, formSettingsQuery, OwnAddressNote } from '@/features/contacts/FormSettings';
import { LeadsTable } from '@/features/contacts/LeadsTable';
import {
  CONTACT_STATUS_LABEL,
  CONTACT_STATUSES,
  ContactStatusBadge,
} from '@/features/contacts/status';
import { useProject } from '@/features/projects/use-project';
import { cn } from '@/lib/utils';

/** Search only earns its space once there are enough leads to look through. */
const SEARCH_FROM = 8;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

const initialOf = (text: string) => text.trim().charAt(0).toUpperCase() || '?';

const fieldText = (value: Contact['fields'][number]['value']) =>
  Array.isArray(value) ? value.join(', ') : value;

/** CLONE-IMPORT-PLAN LF3.1: who it is and what they sent; a form without name, email or phone shows its first two
 * answers instead. */
function rowText(contact: Contact): { title: string; summary: string } {
  const title = contact.name || contact.email || contact.phone;
  const others = contact.fields.filter((field) => !['name', 'email', 'phone'].includes(field.name));
  const [first, second] = others;
  if (title) {
    return {
      title,
      summary:
        contact.message ??
        (first ? `${first.label}: ${fieldText(first.value)}` : 'Left their contact details'),
    };
  }
  return {
    title: first ? fieldText(first.value) : 'Someone',
    summary: second ? `${second.label}: ${fieldText(second.value)}` : (contact.message ?? ''),
  };
}

/** "contact" → "Contact", "quote_request" → "Quote request". */
const formLabel = (formKey: string) => {
  const words = formKey.replaceAll(/[_-]+/g, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/**
 * The Leads tab of the project panel: everyone who filled in the site's contact form, one row each, with a status
 * filter and search once there are enough. Restored 2026-10-17 (it was removed by mistake on 2026-10-15); a
 * capability since CB18, on once the site has a form (the AI, a saved <LeadForm> or a lead turns it on).
 */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('leads')) {
    return <CapabilityOff capability="leads" />;
  }
  return <LeadsView />;
}

function LeadsView() {
  const project = useProject();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');
  const debouncedSearch = useDebouncedValue(searchInput, 300);
  const status = (searchParams.get('status') ?? null) as ContactStatus | null;
  const form = searchParams.get('form') ?? undefined;
  const asTable = Boolean(form) && searchParams.get('view') === 'table';
  const settingsOpen = searchParams.get('settings') === 'forms';
  const forms = useQuery(contactFormsQuery(project.id)).data?.forms ?? [];
  const ownEndpoint = useQuery(formSettingsQuery(project.id)).data?.ownEndpoint ?? null;
  const setParam = (key: string, value: string | null) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (value) {
          params.set(key, value);
        } else {
          params.delete(key);
        }
        if (key === 'form' && !value) params.delete('view');
        return params;
      },
      { replace: true },
    );

  useEffect(() => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (debouncedSearch) {
          next.set('q', debouncedSearch);
        } else {
          next.delete('q');
        }
        return next;
      },
      { replace: true },
    );
  }, [debouncedSearch, setSearchParams]);

  const setStatus = (next: ContactStatus | null) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (next) {
          params.set('status', next);
        } else {
          params.delete('status');
        }
        return params;
      },
      { replace: true },
    );

  const query = searchParams.get('q') ?? undefined;
  const contacts = useInfiniteQuery(
    contactsQuery(project.id, { status: status ? [status] : [], q: query, form }),
  );
  const items = contacts.data?.pages.flatMap((page) => page.items) ?? [];
  const counts: Partial<Record<ContactStatus, number>> =
    contacts.data?.pages[0]?.statusCounts ?? {};
  const allCount = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const filtered = status !== null || Boolean(query) || Boolean(form);
  // Only the statuses that have leads (and the one picked): no tabs that lead to an empty list.
  const filters: { value: ContactStatus | null; label: string; count: number }[] = [
    { value: null, label: 'All', count: allCount },
    ...CONTACT_STATUSES.filter((value) => (counts[value] ?? 0) > 0 || value === status).map(
      (value) => ({ value, label: CONTACT_STATUS_LABEL[value], count: counts[value] ?? 0 }),
    ),
  ];
  const searchable = allCount >= SEARCH_FROM || Boolean(query);
  // With every lead in one status the tabs would only repeat the list, so they wait for a second one.
  const showFilters = allCount > 0 && (filters.length > 2 || searchable || status !== null);

  return (
    <div className="@container flex min-w-0 flex-col">
      <h1 className="sr-only">Leads</h1>
      <div className="flex items-center gap-1.5 px-3 pt-2">
        {/* LF3.1: a form filter once leads came through more than one form. */}
        {(forms.length > 1 || form) && (
          <select
            aria-label="Form"
            value={form ?? ''}
            onChange={(event) => setParam('form', event.target.value || null)}
            className="h-7 rounded-md bg-foreground/[0.05] px-2 text-xs outline-none"
          >
            <option value="">All forms</option>
            {forms.map((entry) => (
              <option key={entry.formKey} value={entry.formKey}>
                {formLabel(entry.formKey)} ({entry.count})
              </option>
            ))}
          </select>
        )}
        {form && (
          <Button
            type="button"
            size="sm"
            variant={asTable ? 'secondary' : 'ghost'}
            aria-pressed={asTable}
            onClick={() => setParam('view', asTable ? null : 'table')}
            className="h-7"
          >
            <Table2 aria-hidden />
            Table
          </Button>
        )}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Form settings"
          title="Form settings"
          onClick={() => setParam('settings', 'forms')}
          className="ml-auto"
        >
          <Settings2 aria-hidden />
        </Button>
      </div>
      {ownEndpoint && <OwnAddressNote projectId={project.id} url={ownEndpoint} />}
      <ContactDrawer
        open={settingsOpen}
        onOpenChange={(open) => !open && setParam('settings', null)}
        title="Form settings"
      >
        <FormSettings projectId={project.id} />
      </ContactDrawer>
      {asTable && form ? (
        <LeadsTable projectId={project.id} formKey={form} />
      ) : (
        <>
          {showFilters && (
            <nav aria-label="Lead status" className={PANEL_TAB_ROW}>
              {filters.map((filter) => (
                <button
                  key={filter.label}
                  type="button"
                  aria-pressed={status === filter.value}
                  onClick={() => setStatus(filter.value)}
                  className={panelTabClass(status === filter.value)}
                >
                  {filter.label}
                  <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
                    {filter.count}
                  </span>
                </button>
              ))}
              {searchable && (
                <span className="flex flex-1 items-center justify-end py-1 pr-1.5 pl-2">
                  <label className="flex h-7 w-40 items-center gap-1.5 rounded-md bg-foreground/[0.05] px-2 text-xs @md:w-52">
                    <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <input
                      type="search"
                      value={searchInput}
                      onChange={(event) => setSearchInput(event.target.value)}
                      placeholder="Search leads"
                      aria-label="Search leads"
                      autoComplete="off"
                      className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
                    />
                  </label>
                </span>
              )}
            </nav>
          )}

          {contacts.isPending ? (
            <FullPageSpinner />
          ) : contacts.isError ? (
            <InlineError message="Leads didn't load." onRetry={() => void contacts.refetch()} />
          ) : items.length === 0 ? (
            filtered ? (
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                <p className="text-[13px] text-muted-foreground">No leads match these filters.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearchInput('');
                    setSearchParams({}, { replace: true });
                  }}
                >
                  Clear filters
                </Button>
              </div>
            ) : (
              <PanelEmpty
                capability="leads"
                title="No leads yet"
                description={
                  project.liveUrl
                    ? 'When someone fills in the contact form on your site, they show up here.'
                    : 'Publish your site and the people who contact you will show up here.'
                }
                action={
                  project.liveUrl ? (
                    <div className="flex items-center gap-1 rounded-full bg-card py-0.5 pr-0.5 pl-3 text-[13px] shadow-soft">
                      <span className="truncate">
                        {project.liveUrl.replace(/^https?:\/\//, '')}
                      </span>
                      <CopyButton value={project.liveUrl} variant="ghost" size="sm" />
                    </div>
                  ) : undefined
                }
              />
            )
          ) : (
            <ul className="stagger divide-y divide-separator border-b border-separator">
              {items.map((contact) => {
                const { title: name, summary } = rowText(contact);
                return (
                  <li key={contact.id}>
                    <Link
                      to={`/projects/${project.id}/contacts/${contact.id}`}
                      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-foreground/[0.03]"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                          contact.status === 'NEW'
                            ? 'bg-brand-soft text-brand-soft-foreground'
                            : 'bg-foreground/[0.06]',
                        )}
                      >
                        {initialOf(name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            'block truncate text-[13px]',
                            contact.status === 'NEW' ? 'font-semibold' : 'font-medium',
                          )}
                        >
                          {name}
                        </span>
                        <span className="block truncate text-[13px] text-muted-foreground">
                          {summary}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <time
                          dateTime={contact.createdAt}
                          title={formatExactTime(contact.createdAt)}
                          className="text-xs text-muted-foreground"
                        >
                          {formatRelativeTime(contact.createdAt)}
                        </time>
                        {contact.status !== 'NEW' && <ContactStatusBadge status={contact.status} />}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          {contacts.hasNextPage && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void contacts.fetchNextPage()}
              disabled={contacts.isFetchingNextPage}
              className="my-3 self-center"
            >
              Show more
            </Button>
          )}
        </>
      )}

      <Outlet />
    </div>
  );
}
