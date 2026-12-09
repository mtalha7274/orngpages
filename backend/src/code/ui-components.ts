import { INTERACTIVE_UI_FILES, INTERACTIVE_UI_INVENTORY } from './ui-components-interactive';

/**
 * BUILDER-QUALITY-PLAN BQ3.3: shadcn/ui-style components every new (Tailwind) project starts with, as its own files in
 * `src/components/ui`, the way shadcn/ui works: the model knows their API by heart, uses them instead of hand-rolled
 * markup, and restyles them in place to fit the design. They're static-safe (no browser code), so they render on
 * every page; the accordion is a styled `<details>`. Helpers (`cn`, `cva`, `Slot`) come from the kit.
 */

const BUTTON = `import type { ButtonHTMLAttributes } from 'react';
import { cn, cva, Slot, type VariantProps } from '@orngpages/site-kit';

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-button text-sm font-medium no-underline transition-all outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
        secondary: 'bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80',
        outline:
          'border border-border bg-background text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground',
        ghost: 'text-foreground hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
        destructive: 'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90',
      },
      size: {
        default: 'h-11 px-6',
        sm: 'h-9 px-4',
        lg: 'h-12 px-8 text-base',
        icon: 'size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

/** \`asChild\` styles its child instead: \`<Button asChild><Link to="/contact">Get a quote</Link></Button>\`. */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
  );
}
`;

const CARD = `import type { HTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card"
      className={cn(
        'flex flex-col gap-6 rounded-xl border border-border bg-card py-6 text-card-foreground shadow-sm',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card-header" className={cn('grid gap-1.5 px-6', className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      data-slot="card-title"
      className={cn('font-heading text-lg leading-tight font-semibold', className)}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p data-slot="card-description" className={cn('text-sm text-muted-foreground', className)} {...props} />
  );
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="card-content" className={cn('px-6', className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div data-slot="card-footer" className={cn('flex items-center gap-3 px-6', className)} {...props} />
  );
}
`;

const BADGE = `import type { HTMLAttributes } from 'react';
import { cn, cva, type VariantProps } from '@orngpages/site-kit';

export const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium [&>svg]:size-3',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        soft: 'border-transparent bg-primary/10 text-primary',
        outline: 'border-border text-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export function Badge({
  className,
  variant,
  ...props
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}
`;

const FIELD_BASE =
  'w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-base text-foreground shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm';

const INPUT = `import type { InputHTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

export function Input({ className, type, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn('h-11 ${FIELD_BASE}', className)}
      {...props}
    />
  );
}
`;

const TEXTAREA = `import type { TextareaHTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn('min-h-28 ${FIELD_BASE}', className)}
      {...props}
    />
  );
}
`;

const LABEL = `import type { LabelHTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      data-slot="label"
      className={cn('flex items-center gap-2 text-sm leading-none font-medium select-none', className)}
      {...props}
    />
  );
}
`;

const SEPARATOR = `import type { HTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

export function Separator({
  className,
  orientation = 'horizontal',
  ...props
}: HTMLAttributes<HTMLDivElement> & { orientation?: 'horizontal' | 'vertical' }) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      data-slot="separator"
      className={cn(
        'shrink-0 bg-border',
        orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px',
        className,
      )}
      {...props}
    />
  );
}
`;

const AVATAR = `import type { HTMLAttributes, ImgHTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

/** A round photo with initials under it (they show when there's no photo). */
export function Avatar({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      data-slot="avatar"
      className={cn('relative flex size-10 shrink-0 overflow-hidden rounded-full', className)}
      {...props}
    />
  );
}

export function AvatarImage({ className, alt = '', ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  return (
    <img
      data-slot="avatar-image"
      alt={alt}
      className={cn('absolute inset-0 size-full object-cover', className)}
      {...props}
    />
  );
}

export function AvatarFallback({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      data-slot="avatar-fallback"
      className={cn(
        'flex size-full items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}
`;

const ACCORDION = `import type { DetailsHTMLAttributes, HTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';
import { ChevronDown } from 'lucide-react';

/** Opens and closes without any script (a styled \`<details>\`), so it works on every page. */
export function Accordion({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="accordion" className={cn('w-full', className)} {...props} />;
}

export function AccordionItem({ className, ...props }: DetailsHTMLAttributes<HTMLDetailsElement>) {
  return (
    <details
      data-slot="accordion-item"
      className={cn('group border-b border-border last:border-b-0', className)}
      {...props}
    />
  );
}

export function AccordionTrigger({ className, children, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <summary
      data-slot="accordion-trigger"
      className={cn(
        'flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-left font-medium transition-colors hover:text-primary [&::-webkit-details-marker]:hidden',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
    </summary>
  );
}

export function AccordionContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="accordion-content"
      className={cn('pb-4 text-muted-foreground', className)}
      {...props}
    />
  );
}
`;

const UTILS = `// shadcn/ui's \`cn\` (class merging that knows Tailwind), for \`import { cn } from '../lib/utils'\`.
export { cn } from '@orngpages/site-kit';
`;

/** The files, by path. */
export const UI_COMPONENT_FILES: Readonly<Record<string, string>> = {
  'src/components/ui/button.tsx': BUTTON,
  'src/components/ui/card.tsx': CARD,
  'src/components/ui/badge.tsx': BADGE,
  'src/components/ui/input.tsx': INPUT,
  'src/components/ui/textarea.tsx': TEXTAREA,
  'src/components/ui/label.tsx': LABEL,
  'src/components/ui/separator.tsx': SEPARATOR,
  'src/components/ui/avatar.tsx': AVATAR,
  'src/components/ui/accordion.tsx': ACCORDION,
  // BQ3.3 / BQ8.1: the interactive set, built on the browser (popover, radios, native inputs), not Radix.
  ...INTERACTIVE_UI_FILES,
  'src/lib/utils.ts': UTILS,
};

/** What each one is, for the prompt and the file list (the model knows shadcn/ui's API; this says what's here). */
export const UI_INVENTORY = [
  '`button`: Button (variant default | secondary | outline | ghost | link | destructive; size sm | default | lg | icon; `asChild` to style a Link), buttonVariants',
  '`card`: Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter',
  '`badge`: Badge (variant default | secondary | soft | outline)',
  '`input`, `textarea`, `label`: Input, Textarea, Label',
  '`separator`: Separator (orientation)',
  '`avatar`: Avatar, AvatarImage, AvatarFallback',
  '`accordion`: Accordion, AccordionItem (`open` to start open), AccordionTrigger, AccordionContent (no script needed)',
  ...INTERACTIVE_UI_INVENTORY,
] as const;

/** The note that stands in for the unchanged component files in the model's context. */
export function uiComponentsNote(): string {
  return [
    "UI components in src/components/ui (shadcn/ui, as the starter ships them; not shown: import them, e.g. `import { Button } from '../components/ui/button'`, and `read_file` one only to restyle it):",
    ...UI_INVENTORY.map((line) => `- ${line}`),
    '- `src/lib/utils.ts`: cn',
    "All of them work on static pages with no script (Dialog, Sheet, DropdownMenu and Popover are the browser's popover; Tabs, Tooltip, Select, Checkbox and Switch are CSS and native inputs), except toast. Never import Radix, sonner or another UI package: these are the components.",
  ].join('\n');
}
