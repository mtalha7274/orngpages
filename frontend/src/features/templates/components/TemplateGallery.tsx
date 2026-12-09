import type { SiteTemplateSummary } from '@repo/shared';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { TemplateCard } from './TemplateCard';

/** The template grid with a search by trade, for the public gallery and a new site's gallery. With dozens of trades a
 * row of filter buttons gets too long, so owners type theirs instead ("plumb", "salon", "café"). */
export function TemplateGallery({
  items,
  pending,
  onPreview,
}: {
  items: readonly SiteTemplateSummary[];
  pending: boolean;
  onPreview: (template: SiteTemplateSummary) => void;
}) {
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items.filter((item) => {
    const text = `${item.name} ${item.category} ${item.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <>
      {items.length > 6 && (
        <label className="mt-6 flex h-9 w-full max-w-sm items-center gap-2 rounded-full bg-mist px-3.5 text-sm">
          <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by trade, e.g. plumber, salon, café"
            aria-label="Search templates"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          />
        </label>
      )}
      <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy={pending}>
        {pending
          ? [0, 1, 2, 3, 4, 5].map((index) => (
              <li key={index} className="overflow-hidden rounded-2xl border bg-card">
                <Skeleton className="aspect-[16/10] w-full rounded-none" />
                <div className="flex flex-col gap-2 p-4">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-4 w-full" />
                </div>
              </li>
            ))
          : shown.map((template) => (
              <TemplateCard
                key={template.slug}
                template={template}
                onPreview={() => onPreview(template)}
              />
            ))}
      </ul>
      {!pending && items.length === 0 && (
        <p className="mt-10 text-sm text-muted-foreground">No templates yet. Check back soon.</p>
      )}
      {!pending && items.length > 0 && shown.length === 0 && (
        <p className="mt-10 text-sm text-muted-foreground">
          No template for “{query.trim()}” yet. Try another word, or describe your business and the
          AI will build a project for it.
        </p>
      )}
    </>
  );
}
