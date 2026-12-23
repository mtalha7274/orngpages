import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { HelpTip } from './HelpTip';

/** Quieter fields for the panel's settings tabs: a faint border and fill on the rows' background (focus still shows the
 * usual ring). Pass it to an Input, Textarea or select there; inputs elsewhere in the app keep their own look. */
/** The Settings page's text fields (project name, custom domain, transfer email): one pill, the Data picker's look. */
export const SETTINGS_PILL_FIELD =
  'h-8 rounded-full border-foreground/10 bg-neutral-button px-3.5 text-[13px] hover:border-foreground/20 focus-visible:bg-neutral-button md:text-[13px] dark:bg-neutral-button dark:focus-visible:bg-neutral-button';

export const SETTING_FIELD =
  'border-separator bg-foreground/[0.02] hover:border-border dark:bg-foreground/[0.03]';

/** Lines between a card's rows, inset to the rows' own padding. For rows that share a wrapper inside the card. */
export const SETTINGS_ROWS =
  '[&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:inset-x-4 [&>*+*]:before:top-0 [&>*+*]:before:h-px [&>*+*]:before:bg-foreground/[0.07]';

/** One titled group of settings, like a phone's settings: the title as plain text on the panel's background (the
 * sidebar's color), then the rows together in one rounded card with a soft border and lines between them that stop
 * short of its edges. Anything that isn't a label-and-value row (a form, a panel) just sits inside the card. The
 * section's one-line description sits under the card, at the end of the section. */
export function SettingsGroup({
  id,
  title,
  description,
  aside,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  /** Something small at the title's right, like a usage ring (CLONE-IMPORT-PLAN MB2.3). */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-6 px-5 pt-9 first:pt-6 last:pb-8 @lg:px-8"
    >
      {aside ? (
        <div className="flex items-center justify-between gap-3 pr-2 pb-1.5 pl-4">
          <h2 id={`${id}-title`} className="text-[15px] font-semibold tracking-tight">
            {title}
          </h2>
          {aside}
        </div>
      ) : (
        <h2 id={`${id}-title`} className="px-4 pb-2.5 text-[15px] font-semibold tracking-tight">
          {title}
        </h2>
      )}
      <div
        data-settings-card=""
        className={cn(
          'overflow-hidden rounded-2xl border border-foreground/[0.08] bg-card shadow-[0_1px_2px_rgb(46_53_64/0.04)] dark:shadow-none',
          SETTINGS_ROWS,
        )}
      >
        {children}
      </div>
      {description && (
        <p className="px-4 pt-2 text-[13px] text-pretty text-muted-foreground">{description}</p>
      )}
    </section>
  );
}

/** A label beside its control; what it does sits behind a question mark beside the label. `layout`: `beside` at any
 * width (a short value), `responsive` beside from wide panels up (a field), `stacked` always below (wide content). */
export function SettingRow({
  label,
  description,
  htmlFor,
  layout = 'responsive',
  children,
}: {
  label: string;
  description?: ReactNode;
  htmlFor?: string;
  layout?: 'beside' | 'responsive' | 'stacked';
  children: ReactNode;
}) {
  const Label = htmlFor ? 'label' : 'p';
  const stacked = layout === 'stacked';
  return (
    <div
      className={cn(
        'flex gap-3 px-4 py-3',
        layout === 'beside' ? 'flex-row items-center justify-between gap-6' : 'flex-col',
        layout === 'responsive' && '@lg:flex-row @lg:items-center @lg:justify-between @lg:gap-8',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 @lg:max-w-sm">
        <Label {...(htmlFor ? { htmlFor } : {})} className="text-[13px] font-medium">
          {label}
        </Label>
        {description && <HelpTip label={label}>{description}</HelpTip>}
      </div>
      <div className={cn('min-w-0', layout === 'beside' && 'shrink-0', !stacked && '@lg:shrink-0')}>
        {children}
      </div>
    </div>
  );
}
