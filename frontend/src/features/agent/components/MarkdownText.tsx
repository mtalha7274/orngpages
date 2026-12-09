import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';

/** External links open in a new tab (F7.3.1). Module-level so react-markdown gets a stable component map. Raw HTML
 * is never rendered (react-markdown escapes it without `rehype-raw`). */
const MARKDOWN_COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

/** An owner's file (FA4.2, FA8.3): images aren't fetched from wherever the file points; their text shows instead. */
const DOCUMENT_COMPONENTS: Components = {
  ...MARKDOWN_COMPONENTS,
  img: ({ alt }) => (alt ? <span className="text-muted-foreground">[{alt}]</span> : null),
};

/** The chat's Markdown: headings, lists and paragraphs spaced like a short document (Bolt's summaries), not a wall
 * of text. `document` is for an attached file: tables and code blocks styled, remote images not loaded. */
export function MarkdownText({ text, document = false }: { text: string; document?: boolean }) {
  return (
    <div
      className={cn(
        'max-w-none [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded-md [&_code]:bg-mist [&_code]:px-1 [&_h1]:mt-4 [&_h1]:mb-1.5 [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:font-semibold [&_li]:mt-1.5 [&_li]:pl-0.5 [&_li::marker]:text-muted-foreground [&_ol]:list-decimal [&_ol]:pl-5 [&_ol+p]:mt-3 [&_p+ol]:mt-2 [&_p+p]:mt-3 [&_p+ul]:mt-2 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ul+p]:mt-3 [&>*:first-child]:mt-0',
        document &&
          'text-sm leading-relaxed [&_blockquote]:mt-3 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_h1]:text-lg [&_h2]:text-base [&_hr]:my-4 [&_pre]:mt-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-mist [&_pre]:p-3 [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:mt-3 [&_table]:w-full [&_table]:text-xs [&_td]:border-t [&_td]:py-1 [&_td]:pr-3 [&_th]:py-1 [&_th]:pr-3 [&_th]:text-left [&_th]:font-medium',
      )}
    >
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={document ? DOCUMENT_COMPONENTS : MARKDOWN_COMPONENTS}
      >
        {text}
      </Markdown>
    </div>
  );
}
