import type { McpHost } from '@repo/shared/mcp';
import { CodeXml } from 'lucide-react';
import { cn } from '@/lib/utils';

/** The logo files in `./logos` (see its README), by app id. */
const FILES = import.meta.glob<string>('./logos/*.{svg,png}', {
  eager: true,
  query: '?url',
  import: 'default',
});

interface Logo {
  url: string;
  /** One colour: drawn in the text colour, so a black logo still shows on dark. */
  mono: boolean;
}

const LOGOS = new Map<string, Logo>(
  Object.entries(FILES).map(([path, url]) => {
    const file = path.split('/').pop()!;
    const id = file.replace(/(\.mono)?\.(svg|png)$/, '');
    return [id, { url, mono: file.includes('.mono.') }];
  }),
);

/** An app's logo (the connect card, the log's top bar); a plain code mark for an app without one. */
export function AppLogo({
  host,
  className,
}: {
  /** One of our hosts, or any app by name (an id without a logo file shows the plain mark). */
  host: Pick<McpHost, 'name'> & { id: string };
  className?: string;
}) {
  const logo = LOGOS.get(host.id);
  if (!logo) {
    // No logo file we may show (VS Code's brand rules don't allow its icon next to its name): a plain code mark.
    return (
      <CodeXml
        aria-hidden
        data-logo="generic"
        className={cn('size-5 shrink-0 text-muted-foreground', className)}
      />
    );
  }
  if (logo.mono) {
    const mask = `url("${logo.url}") center / contain no-repeat`;
    return (
      <span
        aria-hidden
        data-logo={host.id}
        className={cn('inline-block size-5 shrink-0 bg-current', className)}
        style={{ mask, WebkitMask: mask }}
      />
    );
  }
  return (
    <img
      src={logo.url}
      alt=""
      aria-hidden
      data-logo={host.id}
      className={cn('size-5 shrink-0 object-contain', className)}
    />
  );
}
