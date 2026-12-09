import type { SiteTemplateSummary } from '@repo/shared';
import { Eye, LayoutTemplate } from 'lucide-react';

/** One template in a gallery: one quiet card, opened to preview it (nobody picks a template without looking at it
 * first). The description stays to two lines; the preview shows the rest. */
export function TemplateCard({
  template,
  onPreview,
}: {
  template: SiteTemplateSummary;
  onPreview: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onPreview}
        aria-label={`Preview the ${template.name} template`}
        className="group flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-card text-left transition-shadow duration-300 hover:shadow-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="relative block overflow-hidden border-b bg-muted">
          {template.thumbnailUrl ? (
            <img
              src={template.thumbnailUrl}
              alt=""
              loading="lazy"
              className="aspect-[16/10] w-full object-cover object-top transition-transform duration-500 ease-smooth group-hover:scale-[1.02]"
            />
          ) : (
            <span className="flex aspect-[16/10] items-center justify-center text-muted-foreground">
              <LayoutTemplate aria-hidden className="size-8" />
            </span>
          )}
          <span className="absolute right-3 bottom-3 flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1 text-xs font-medium opacity-0 shadow-soft backdrop-blur-sm transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100">
            <Eye aria-hidden className="size-3.5" />
            Preview
          </span>
        </span>
        <span className="flex flex-col gap-1 p-4">
          <span className="flex items-baseline gap-2">
            <span className="text-sm font-semibold">{template.name}</span>
            <span className="truncate text-xs text-muted-foreground">{template.category}</span>
          </span>
          <span className="line-clamp-2 text-sm text-muted-foreground">{template.description}</span>
        </span>
      </button>
    </li>
  );
}
