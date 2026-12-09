import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border-transparent bg-slate text-paper shadow-press hover:bg-[color-mix(in_oklab,var(--color-slate),black_14%)] hover:shadow-soft',
  secondary:
    'border-pebble bg-panel text-ink hover:border-[color-mix(in_oklab,var(--color-pebble),var(--color-slate)_25%)] hover:bg-mist',
  danger: 'border-transparent bg-danger/10 text-danger hover:bg-danger/18',
  ghost: 'border-transparent text-muted hover:bg-mist hover:text-ink',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-full border font-semibold whitespace-nowrap transition-[transform,background-color,border-color,box-shadow] duration-300 ease-spring select-none active:scale-[0.96] active:duration-100 disabled:pointer-events-none disabled:opacity-45',
        size === 'sm' ? 'h-8 px-3 text-[0.8125rem]' : 'h-9 px-4 text-sm',
        BUTTON_VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}

const FIELD =
  'h-10 rounded-xl border border-pebble bg-panel px-3.5 text-sm text-ink outline-none transition-[border-color,box-shadow] placeholder:text-muted/70 focus:border-slate focus:ring-4 focus:ring-slate/15';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(FIELD, 'w-full', className)} {...props} />;
}

export function Select({
  className,
  options,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  return (
    // Our own chevron: the native one sits against the right border on Android Chrome, whatever the padding.
    <span className={cx('relative', className ? 'inline-flex' : 'flex w-full')}>
      <select className={cx(FIELD, 'appearance-none pr-9', className ?? 'w-full')} {...props}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
      />
    </span>
  );
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(FIELD, 'h-auto min-h-20 w-full py-2', className)} {...props} />;
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-semibold">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Card({
  title,
  actions,
  children,
  className,
  padded = true,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section
      className={cx(
        'rounded-card border-line/70 bg-panel overflow-hidden border shadow-soft',
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-4 pb-3">
          <h2 className="text-[1.0625rem] font-semibold">{title}</h2>
          {actions && <div className="flex flex-wrap gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={padded ? 'px-5 pt-1 pb-5' : 'border-line/70 border-t'}>{children}</div>
    </section>
  );
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'bg-mist text-muted',
  ok: 'bg-ok-soft text-ok-soft-foreground',
  warn: 'bg-warn-soft text-warn-soft-foreground',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-brand-soft text-slate',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap',
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Stat({
  label,
  value,
  hint,
  flat = false,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** Inside a card: a tinted tile instead of another raised card. */
  flat?: boolean;
}) {
  return (
    <div
      className={cx(
        'rounded-card px-5 py-4',
        flat ? 'bg-mist/55' : 'border-line/70 bg-panel border shadow-soft',
      )}
    >
      <div className="text-[0.8125rem] font-medium text-muted">{label}</div>
      <div className="mt-2 font-heading text-[1.75rem] leading-none font-bold tracking-tight tabular-nums">
        {value}
      </div>
      {hint && <div className="mt-2 text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** An on/off switch that saves on its own (no form). `label` names it for screen readers. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-300 ease-spring disabled:opacity-45',
        checked ? 'bg-slate' : 'bg-pebble/70',
      )}
    >
      <span
        aria-hidden
        className={cx(
          'bg-panel size-5 rounded-full shadow-press transition-transform duration-300 ease-spring',
          checked ? 'translate-x-[1.125rem]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

export function KeyValues({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-5 gap-y-2 text-sm">
      {items.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{key}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-muted">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      {label}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="bg-danger-soft text-danger rounded-xl px-3.5 py-2.5 text-sm">
      {error instanceof Error ? error.message : 'Something went wrong.'}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-6 py-10 text-center text-sm text-muted">{children}</div>;
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] leading-tight font-bold break-words">{title}</h1>
        {subtitle && <div className="mt-1.5 text-sm text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** The API's sort key, when the column sorts. */
  sort?: string;
  align?: 'right';
  className?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  sort,
  onSort,
  empty = 'Nothing here.',
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  sort?: { key?: string; dir: 'asc' | 'desc' };
  onSort?: (key: string) => void;
  empty?: ReactNode;
}) {
  if (rows.length === 0) {
    return <Empty>{empty}</Empty>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-line/70 border-b text-left text-xs text-muted">
            {columns.map((column) => (
              <th
                key={column.key}
                className={cx(
                  'px-5 py-2.5 font-semibold whitespace-nowrap',
                  column.align === 'right' && 'text-right',
                )}
              >
                {column.sort && onSort ? (
                  <button
                    type="button"
                    className="hover:text-ink"
                    onClick={() => onSort(column.sort!)}
                  >
                    {column.header}
                    {sort?.key === column.sort ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                ) : (
                  column.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cx(
                'border-line/60 border-b transition-colors last:border-0',
                onRowClick && 'cursor-pointer hover:bg-mist/60',
              )}
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cx(
                    'px-5 py-3 align-top',
                    column.align === 'right' && 'text-right tabular-nums',
                    column.className,
                  )}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="border-line/70 flex items-center justify-between gap-2 border-t px-5 py-2.5 text-xs text-muted">
      <span>
        {total === 0
          ? 'No results'
          : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total.toLocaleString()}`}
      </span>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="size-3.5" aria-hidden /> Prev
        </Button>
        <span>
          {page} / {pages}
        </span>
        <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next <ChevronRight className="size-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

export function Json({ value }: { value: unknown }) {
  return (
    <pre className="max-h-80 overflow-auto rounded-xl bg-mist/70 p-3 font-mono text-xs whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
