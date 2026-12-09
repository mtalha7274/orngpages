import { ExternalLink, Link2 } from 'lucide-react';

interface LinkCardProps {
  url: string;
  host: string;
  title: string | null;
  description: string | null;
  colors: string[];
}

/** A link the owner shared, as the AI read it: what the page is, plus a strip of any colors found in it. */
export function LinkCard({ url, host, title, description, colors }: LinkCardProps) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="group/link block w-full max-w-sm lift animate-rise overflow-hidden rounded-2xl bg-card ring-1 ring-border"
    >
      {colors.length > 0 && (
        <div className="flex h-14">
          {colors.map((color, index) => (
            <span
              key={color}
              title={color}
              className="relative flex flex-1 origin-bottom animate-grow-up items-end justify-center pb-1.5 transition-[flex-grow] duration-500 ease-spring hover:flex-[1.6]"
              style={{ backgroundColor: color, animationDelay: `${index * 60}ms` }}
            >
              <span className="rounded-full bg-card/85 px-1.5 text-[10px] font-medium text-ink opacity-0 transition-opacity group-hover/link:opacity-100">
                {color}
              </span>
            </span>
          ))}
        </div>
      )}
      <span className="flex items-start gap-3 p-3.5">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-mist text-slate">
          <Link2 aria-hidden className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            {host}
            <ExternalLink
              aria-hidden
              className="size-3 opacity-0 transition-opacity group-hover/link:opacity-100"
            />
          </span>
          <span className="line-clamp-1 font-heading text-sm font-semibold">{title ?? url}</span>
          {description && (
            <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{description}</span>
          )}
        </span>
      </span>
    </a>
  );
}
