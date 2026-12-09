/**
 * BUILDER-QUALITY-PLAN BQ3.3 / BQ8.1: the interactive shadcn/ui components, as the project's own files beside the static
 * set (`ui-components.ts`). Same names and props as shadcn/ui, so the model writes what it knows, but built on the
 * browser instead of Radix: Dialog, Sheet, DropdownMenu and Popover are the HTML popover (a click opens, Escape or a
 * click outside closes), Tabs are radio inputs the kit's CSS turns into tabs (`INTERACTIVE_CSS`), Tooltip is CSS,
 * Select, Checkbox and Switch are the browser's own inputs. None needs a script, so they work on static pages as well
 * as app pages, and no package is added to a site's bundle. Only `toast` needs the page's script (app pages).
 */

const POPOVER = `import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { cn, Slot } from '@orngpages/site-kit';

/**
 * The browser's popover: a click on the trigger opens it, Escape or a click outside closes it, with no script, so it
 * works on every page. Dialog, Sheet and DropdownMenu are built on it. On an app page, \`open\` and \`onOpenChange\`
 * control it from state.
 */
interface PopoverState {
  id: string;
  anchor: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const PopoverContext = createContext<PopoverState>({ id: '', anchor: '' });

export function PopoverRoot({
  open,
  onOpenChange,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const key = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <PopoverContext.Provider value={{ id: 'popover-' + key, anchor: '--popover-' + key, open, onOpenChange }}>
      {children}
    </PopoverContext.Provider>
  );
}

export function usePopover(): PopoverState {
  return useContext(PopoverContext);
}

/** The open panel's element: it follows \`open\` when that's set, and tells \`onOpenChange\` when the browser opens or
 * closes it. */
export function usePopoverPanel() {
  const state = usePopover();
  const ref = useRef<HTMLDivElement>(null);
  const { open, onOpenChange } = state;
  useEffect(() => {
    const panel = ref.current;
    if (!panel || open === undefined) return;
    const shown = panel.matches(':popover-open');
    if (open && !shown) panel.showPopover();
    if (!open && shown) panel.hidePopover();
  }, [open]);
  useEffect(() => {
    const panel = ref.current;
    if (!panel || !onOpenChange) return;
    const toggle = (event: Event) => onOpenChange((event as Event & { newState?: string }).newState === 'open');
    panel.addEventListener('toggle', toggle);
    return () => panel.removeEventListener('toggle', toggle);
  }, [onOpenChange]);
  return { ...state, ref };
}

type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean };

/** The button that opens it (\`asChild\`: put the opening on a Button instead). */
export function PopoverTrigger({ asChild, style, ...props }: TriggerProps) {
  const { id, anchor } = usePopover();
  const Comp = asChild ? Slot : 'button';
  const anchored = { anchorName: anchor } as unknown as CSSProperties;
  return (
    <Comp
      data-slot="popover-trigger"
      type={asChild ? undefined : 'button'}
      popoverTarget={id}
      style={{ ...anchored, ...style }}
      {...props}
    />
  );
}

/** A button that closes the popover it's in (\`asChild\`: on a Button instead). */
export function PopoverClose({ asChild, ...props }: TriggerProps) {
  const { id } = usePopover();
  const Comp = asChild ? Slot : 'button';
  return <Comp type={asChild ? undefined : 'button'} popoverTarget={id} popoverTargetAction="hide" {...props} />;
}

export const Popover = PopoverRoot;

/** A small panel under its trigger (centred on the screen where the browser can't anchor it yet). */
export function PopoverContent({
  className,
  style,
  align = 'center',
  ...props
}: HTMLAttributes<HTMLDivElement> & { align?: 'start' | 'center' | 'end' }) {
  const { id, anchor, ref } = usePopoverPanel();
  const anchored = { positionAnchor: anchor } as unknown as CSSProperties;
  return (
    <div
      ref={ref}
      id={id}
      popover="auto"
      data-slot="popover-content"
      data-align={align}
      style={{ ...anchored, ...style }}
      className={cn(
        'w-72 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-md outline-none',
        className,
      )}
      {...props}
    />
  );
}
`;

const DIALOG = `import type { HTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';
import { X } from 'lucide-react';
import { PopoverClose, PopoverRoot, PopoverTrigger, usePopoverPanel } from './popover';

/** A centred panel over the page. Opens with no script (the browser's popover); Escape or a click outside closes it.
 * On an app page \`open\` and \`onOpenChange\` control it. BQ11.4: the popover doesn't keep focus inside or shut off
 * the page behind, so it doesn't say \`aria-modal\`; Tab from the trigger moves into it. */
export const Dialog = PopoverRoot;
export const DialogTrigger = PopoverTrigger;
export const DialogClose = PopoverClose;

export function DialogContent({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  const { id, ref } = usePopoverPanel();
  return (
    <div
      ref={ref}
      id={id}
      popover="auto"
      role="dialog"
      data-slot="dialog-content"
      className={cn(
        'max-h-[85vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-border bg-background p-6 text-foreground shadow-lg backdrop:bg-black/50',
        className,
      )}
      {...props}
    >
      <div className="grid gap-4">{children}</div>
      <PopoverClose
        aria-label="Close"
        className="absolute top-4 right-4 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="size-4" />
      </PopoverClose>
    </div>
  );
}

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="dialog-header" className={cn('flex flex-col gap-1.5 pr-6', className)} {...props} />;
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}

export function DialogTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 data-slot="dialog-title" className={cn('text-lg leading-tight font-semibold', className)} {...props} />;
}

export function DialogDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p data-slot="dialog-description" className={cn('text-sm text-muted-foreground', className)} {...props} />;
}
`;

const SHEET = `import type { HTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';
import { X } from 'lucide-react';
import { PopoverClose, PopoverRoot, PopoverTrigger, usePopoverPanel } from './popover';

/** A panel that slides in from an edge: a mobile menu, filters, a cart. Opens with no script (the browser's popover),
 * so a mobile menu works on static pages; Escape or a click outside closes it. */
export const Sheet = PopoverRoot;
export const SheetTrigger = PopoverTrigger;
export const SheetClose = PopoverClose;

const SIDES = {
  right: 'inset-y-0 right-0 left-auto h-dvh max-h-none w-3/4 max-w-sm border-l',
  left: 'inset-y-0 right-auto left-0 h-dvh max-h-none w-3/4 max-w-sm border-r',
  top: 'inset-x-0 top-0 bottom-auto w-full max-w-none border-b',
  bottom: 'inset-x-0 top-auto bottom-0 w-full max-w-none border-t',
} as const;

export function SheetContent({
  side = 'right',
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { side?: keyof typeof SIDES }) {
  const { id, ref } = usePopoverPanel();
  return (
    <div
      ref={ref}
      id={id}
      popover="auto"
      role="dialog"
      data-slot="sheet-content"
      data-side={side}
      className={cn(
        'overflow-y-auto border-border bg-background p-6 text-foreground shadow-lg backdrop:bg-black/50',
        SIDES[side],
        className,
      )}
      {...props}
    >
      <div className="flex flex-col gap-4">{children}</div>
      <PopoverClose
        aria-label="Close"
        className="absolute top-4 right-4 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="size-4" />
      </PopoverClose>
    </div>
  );
}

export function SheetHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="sheet-header" className={cn('flex flex-col gap-1.5 pr-6', className)} {...props} />;
}

export function SheetFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="sheet-footer" className={cn('mt-auto flex flex-col gap-2', className)} {...props} />;
}

export function SheetTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 data-slot="sheet-title" className={cn('text-lg font-semibold', className)} {...props} />;
}

export function SheetDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p data-slot="sheet-description" className={cn('text-sm text-muted-foreground', className)} {...props} />;
}
`;

const DROPDOWN_MENU = `import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes } from 'react';
import { cn, Slot } from '@orngpages/site-kit';
import { PopoverRoot, PopoverTrigger, usePopover, usePopoverPanel } from './popover';

/** A menu under its trigger. Opens with no script (the browser's popover); choosing an item, Escape or a click outside
 * closes it. BQ11.5: its items are plain buttons and links reached with Tab, so it doesn't claim the ARIA menu roles,
 * whose arrow-key moves would need a script. */
export const DropdownMenu = PopoverRoot;
export const DropdownMenuTrigger = PopoverTrigger;

export function DropdownMenuContent({
  className,
  style,
  align = 'start',
  ...props
}: HTMLAttributes<HTMLDivElement> & { align?: 'start' | 'center' | 'end' }) {
  const { id, anchor, ref } = usePopoverPanel();
  const anchored = { positionAnchor: anchor } as unknown as CSSProperties;
  return (
    <div
      ref={ref}
      id={id}
      popover="auto"
      data-slot="dropdown-menu-content"
      data-align={align}
      style={{ ...anchored, ...style }}
      className={cn(
        'min-w-48 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md',
        className,
      )}
      {...props}
    />
  );
}

/** An item; choosing it closes the menu. \`onSelect\` runs on an app page; \`asChild\` makes a kit Link the item. */
export function DropdownMenuItem({
  asChild,
  className,
  onSelect,
  onClick,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onSelect'> & { asChild?: boolean; onSelect?: () => void }) {
  const { id } = usePopover();
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      data-slot="dropdown-menu-item"
      type={asChild ? undefined : 'button'}
      popoverTarget={asChild ? undefined : id}
      popoverTargetAction={asChild ? undefined : 'hide'}
      onClick={(event) => {
        onClick?.(event as never);
        onSelect?.();
        if (asChild) document.getElementById(id)?.hidePopover();
      }}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-popover-foreground no-underline transition-colors outline-none hover:bg-muted focus-visible:bg-muted [&_svg]:size-4 [&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuLabel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="dropdown-menu-label"
      className={cn('px-2 py-1.5 text-xs font-medium text-muted-foreground', className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div role="separator" className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />;
}

export function DropdownMenuGroup(props: HTMLAttributes<HTMLDivElement>) {
  return <div role="group" {...props} />;
}
`;

const TABS = `import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useId,
  type HTMLAttributes,
  type LabelHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from '@orngpages/site-kit';

/**
 * Switches with no script: each trigger is a radio, and the kit's CSS shows the panel in the same position as the
 * chosen trigger, so it works on every page (up to 8). BQ11.6: Tabs puts its children in that order itself (the list,
 * then each trigger's TabsContent by \`value\`), so panels may be written in any order. On an app page \`value\` and
 * \`onValueChange\` control it.
 */
interface TabsState {
  name: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

const TabsContext = createContext<TabsState>({ name: 'tabs' });

export function Tabs({
  defaultValue,
  value,
  onValueChange,
  className,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, 'defaultValue'> & {
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
}) {
  const name = 'tabs-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <TabsContext.Provider value={{ name, value, defaultValue, onValueChange }}>
      <div data-slot="tabs" data-tabs="" className={cn('flex flex-col gap-4', className)} {...props}>
        {inTriggerOrder(props.children)}
      </div>
    </TabsContext.Provider>
  );
}

type WithValue = ReactElement<{ value?: string; children?: ReactNode }>;

/** The list first, then the panels in their triggers' order (the CSS matches them by position), then the rest. */
function inTriggerOrder(children: ReactNode): ReactNode {
  const items = Children.toArray(children);
  const list = items.find((child): child is WithValue => isValidElement(child) && child.type === TabsList);
  if (!list) return children;
  const panels = items.filter((child): child is WithValue => isValidElement(child) && child.type === TabsContent);
  const order = Children.toArray(list.props.children)
    .filter((child): child is WithValue => isValidElement(child) && child.type === TabsTrigger)
    .map((trigger) => trigger.props.value);
  const sorted = order.flatMap((value) => panels.filter((panel) => panel.props.value === value).slice(0, 1));
  const rest = items.filter((child) => child !== list && !panels.includes(child as WithValue));
  return [list, ...sorted, ...panels.filter((panel) => !sorted.includes(panel)), ...rest];
}

export function TabsList({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="tabs-list"
      data-tab-list=""
      className={cn(
        'inline-flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-muted p-1 text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  value,
  className,
  children,
  ...props
}: LabelHTMLAttributes<HTMLLabelElement> & { value: string }) {
  const tabs = useContext(TabsContext);
  const checked =
    tabs.value === undefined
      ? { defaultChecked: value === tabs.defaultValue }
      : { checked: value === tabs.value, readOnly: !tabs.onValueChange };
  return (
    <label
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-all hover:text-foreground has-checked:bg-background has-checked:text-foreground has-checked:shadow-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        className,
      )}
      {...props}
    >
      <input
        type="radio"
        name={tabs.name}
        value={value}
        className="sr-only"
        {...checked}
        onChange={() => tabs.onValueChange?.(value)}
      />
      {children}
    </label>
  );
}

export function TabsContent({
  value,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { value: string }) {
  return <div data-slot="tabs-content" data-tab-panel={value} className={cn('outline-none', className)} {...props} />;
}
`;

const TOOLTIP = `import type { HTMLAttributes, ReactNode } from 'react';
import { cn, Slot } from '@orngpages/site-kit';

/** A short label on hover or keyboard focus, in CSS (no script), so it works on every page. Phones have no hover:
 * never hide something needed in a tooltip. */
export function TooltipProvider({ children }: { children?: ReactNode; delayDuration?: number }) {
  return <>{children}</>;
}

export function Tooltip({ children }: { children?: ReactNode }) {
  return (
    <span data-slot="tooltip" className="group/tooltip relative inline-flex">
      {children}
    </span>
  );
}

export function TooltipTrigger({ asChild, ...props }: HTMLAttributes<HTMLElement> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'span';
  return <Comp data-slot="tooltip-trigger" tabIndex={asChild ? undefined : 0} {...props} />;
}

export function TooltipContent({
  className,
  side = 'top',
  ...props
}: HTMLAttributes<HTMLSpanElement> & { side?: 'top' | 'bottom' }) {
  return (
    <span
      role="tooltip"
      data-slot="tooltip-content"
      className={cn(
        'pointer-events-none absolute left-1/2 z-50 w-max max-w-xs -translate-x-1/2 rounded-md bg-foreground px-2.5 py-1.5 text-xs text-background opacity-0 shadow-md transition-opacity duration-150 group-focus-within/tooltip:opacity-100 group-hover/tooltip:opacity-100',
        side === 'bottom' ? 'top-full mt-2' : 'bottom-full mb-2',
        className,
      )}
      {...props}
    />
  );
}
`;

const SELECT = `import { Children, isValidElement, type ReactNode } from 'react';
import { cn } from '@orngpages/site-kit';
import { ChevronDown } from 'lucide-react';

/**
 * shadcn/ui's Select, as the browser's own \`<select>\`: no script, the phone's native picker, sent with a form under
 * \`name\`. The choices are the SelectItem elements inside; SelectValue's \`placeholder\` is the empty first choice;
 * SelectTrigger's \`className\` and \`id\` go on the select (so a Label's \`htmlFor\` finds it).
 */
export function Select({
  value,
  defaultValue,
  onValueChange,
  name,
  required,
  disabled,
  children,
}: {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const options: { value: string; label: ReactNode; disabled?: boolean }[] = [];
  let placeholder: string | undefined;
  let trigger: { className?: string; id?: string } = {};
  const walk = (nodes: ReactNode) =>
    Children.forEach(nodes, (node) => {
      if (!isValidElement(node)) return;
      const props = node.props as {
        value?: string;
        children?: ReactNode;
        disabled?: boolean;
        placeholder?: string;
        className?: string;
        id?: string;
      };
      if (node.type === SelectItem) {
        options.push({ value: props.value ?? '', label: props.children, disabled: props.disabled });
        return;
      }
      if (node.type === SelectValue) placeholder = props.placeholder;
      if (node.type === SelectTrigger) trigger = { className: props.className, id: props.id };
      walk(props.children);
    });
  walk(children);
  // Width and layout classes size the wrapper (so the chevron sits inside); the rest style the select.
  const classes = (trigger.className ?? '').split(/\\s+/).filter(Boolean);
  const sizing = /^(?:[\\w-]+:)*(?:w|min-w|max-w|flex|basis|grow|shrink|self|col-span|order)(?:-|$)/;
  const chosen =
    value === undefined
      ? { defaultValue: defaultValue ?? (placeholder ? '' : undefined) }
      : { value };
  return (
    <span
      data-slot="select"
      className={cn('relative inline-flex w-full', classes.filter((name) => sizing.test(name)).join(' '))}
    >
      <select
        id={trigger.id}
        name={name}
        required={required}
        disabled={disabled}
        {...chosen}
        onChange={(event) => onValueChange?.(event.target.value)}
        className={cn(
          'h-11 w-full cursor-pointer appearance-none rounded-md border border-input bg-background pr-9 pl-3 text-sm text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50',
          classes.filter((name) => !sizing.test(name)).join(' '),
        )}
      >
        {placeholder ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}

export function SelectTrigger(_props: { className?: string; id?: string; children?: ReactNode }) {
  return null;
}

export function SelectValue(_props: { placeholder?: string }) {
  return null;
}

export function SelectContent(_props: { className?: string; children?: ReactNode }) {
  return null;
}

export function SelectGroup(_props: { children?: ReactNode }) {
  return null;
}

export function SelectLabel(_props: { children?: ReactNode }) {
  return null;
}

export function SelectItem(_props: { value: string; disabled?: boolean; children?: ReactNode }) {
  return null;
}
`;

const CHECKBOX = `import type { InputHTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

/** The browser's checkbox in the theme's colour. \`onCheckedChange\` as in shadcn/ui, or a plain \`onChange\`. */
export function Checkbox({
  className,
  onCheckedChange,
  onChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { onCheckedChange?: (checked: boolean) => void }) {
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      className={cn('size-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed', className)}
      onChange={(event) => {
        onChange?.(event);
        onCheckedChange?.(event.target.checked);
      }}
      {...props}
    />
  );
}
`;

const SWITCH = `import type { InputHTMLAttributes } from 'react';
import { cn } from '@orngpages/site-kit';

/** An on/off switch: the browser's checkbox (\`role="switch"\`), so it's sent with a form and needs no script. */
export function Switch({
  className,
  onCheckedChange,
  onChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { onCheckedChange?: (checked: boolean) => void }) {
  return (
    <span data-slot="switch" className={cn('relative inline-flex h-6 w-11 shrink-0', className)}>
      <input
        type="checkbox"
        role="switch"
        className="peer absolute inset-0 z-10 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
        onChange={(event) => {
          onChange?.(event);
          onCheckedChange?.(event.target.checked);
        }}
        {...props}
      />
      <span className="pointer-events-none absolute inset-0 rounded-full bg-input transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-disabled:opacity-50" />
      <span className="pointer-events-none absolute top-0.5 left-0.5 size-5 rounded-full bg-background shadow-sm transition-transform peer-checked:translate-x-5" />
    </span>
  );
}
`;

const SONNER = `import { useSyncExternalStore } from 'react';
import { cn } from '@orngpages/site-kit';
import { CircleAlert, CircleCheck } from 'lucide-react';

/**
 * sonner's API (\`toast('Saved')\`, \`toast.success\`, \`toast.error\`, with \`{ description }\`), shown by one
 * \`<Toaster />\` in the app's layout. App pages only: a toast is shown by the page's script.
 */
interface ToastItem {
  id: number;
  message: string;
  description?: string;
  kind: 'default' | 'success' | 'error';
}

interface ToastOptions {
  description?: string;
  duration?: number;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

function show(kind: ToastItem['kind'], message: string, options: ToastOptions = {}): number {
  const id = nextId++;
  items = [...items, { id, message, description: options.description, kind }].slice(-3);
  changed();
  setTimeout(() => dismiss(id), options.duration ?? 4000);
  return id;
}

function dismiss(id?: number) {
  items = id === undefined ? [] : items.filter((item) => item.id !== id);
  changed();
}

export const toast = Object.assign((message: string, options?: ToastOptions) => show('default', message, options), {
  success: (message: string, options?: ToastOptions) => show('success', message, options),
  error: (message: string, options?: ToastOptions) => show('error', message, options),
  info: (message: string, options?: ToastOptions) => show('default', message, options),
  dismiss,
});

export function Toaster({ className }: { className?: string; position?: string; richColors?: boolean }) {
  const shown = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => items,
    () => items,
  );
  return (
    <ol
      aria-live="polite"
      data-slot="toaster"
      className={cn(
        'pointer-events-none fixed inset-x-0 bottom-4 z-[60] mx-auto flex w-full max-w-sm flex-col gap-2 px-4',
        className,
      )}
    >
      {shown.map((item) => (
        <li
          key={item.id}
          className="pointer-events-auto flex items-start gap-3 rounded-lg border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg"
        >
          {item.kind === 'success' ? (
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          ) : item.kind === 'error' ? (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          ) : null}
          <div className="grid gap-0.5">
            <p className="font-medium">{item.message}</p>
            {item.description ? <p className="text-muted-foreground">{item.description}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
`;

const CAROUSEL = `import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type RefObject,
} from 'react';
import { cn } from '@orngpages/site-kit';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * A row that scrolls sideways an item at a time (CSS scroll snap: swipe, trackpad or keyboard, no script needed).
 * Size items with \`basis-*\` (\`basis-full md:basis-1/2 lg:basis-1/3\`). CarouselPrevious and CarouselNext appear
 * once the page's script runs (app pages); on a static page people swipe or scroll.
 */
const CarouselContext = createContext<{ track: RefObject<HTMLDivElement | null> } | null>(null);

export function Carousel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const track = useRef<HTMLDivElement>(null);
  return (
    <CarouselContext.Provider value={{ track }}>
      <div
        data-slot="carousel"
        role="region"
        aria-roledescription="carousel"
        className={cn('relative', className)}
        {...props}
      />
    </CarouselContext.Provider>
  );
}

export function CarouselContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const context = useContext(CarouselContext);
  return (
    <div
      ref={context?.track}
      data-slot="carousel-content"
      className={cn(
        'flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth pb-2 [scrollbar-width:thin]',
        className,
      )}
      {...props}
    />
  );
}

export function CarouselItem({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="group"
      aria-roledescription="slide"
      data-slot="carousel-item"
      className={cn('min-w-0 shrink-0 grow-0 basis-full snap-start', className)}
      {...props}
    />
  );
}

function useScripted(): boolean {
  const [scripted, setScripted] = useState(false);
  useEffect(() => setScripted(true), []);
  return scripted;
}

function Arrow({
  direction,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { direction: -1 | 1 }) {
  const context = useContext(CarouselContext);
  if (!useScripted()) return null;
  const Icon = direction < 0 ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={direction < 0 ? 'Previous' : 'Next'}
      onClick={() => {
        const track = context?.track.current;
        track?.scrollBy({ left: direction * track.clientWidth, behavior: 'smooth' });
      }}
      className={cn(
        'absolute top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-sm transition-colors hover:bg-muted',
        direction < 0 ? '-left-3' : '-right-3',
        className,
      )}
      {...props}
    >
      <Icon className="size-4" />
    </button>
  );
}

export function CarouselPrevious(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <Arrow direction={-1} {...props} />;
}

export function CarouselNext(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <Arrow direction={1} {...props} />;
}
`;

export const INTERACTIVE_UI_FILES: Readonly<Record<string, string>> = {
  'src/components/ui/popover.tsx': POPOVER,
  'src/components/ui/dialog.tsx': DIALOG,
  'src/components/ui/sheet.tsx': SHEET,
  'src/components/ui/dropdown-menu.tsx': DROPDOWN_MENU,
  'src/components/ui/tabs.tsx': TABS,
  'src/components/ui/tooltip.tsx': TOOLTIP,
  'src/components/ui/select.tsx': SELECT,
  'src/components/ui/checkbox.tsx': CHECKBOX,
  'src/components/ui/switch.tsx': SWITCH,
  'src/components/ui/carousel.tsx': CAROUSEL,
  'src/components/ui/sonner.tsx': SONNER,
};

export const INTERACTIVE_UI_INVENTORY = [
  "`dialog`: Dialog (`open`, `onOpenChange` on app pages), DialogTrigger (`asChild`), DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose: Escape or a click outside closes it; it doesn't keep keyboard focus inside, so keep a dialog short and give it a DialogClose",
  '`sheet`: Sheet, SheetTrigger, SheetContent (side right | left | top | bottom), SheetHeader, SheetTitle, SheetDescription, SheetFooter, SheetClose: a mobile menu, filters, a side panel',
  '`dropdown-menu`: DropdownMenu, DropdownMenuTrigger, DropdownMenuContent (align start | center | end), DropdownMenuItem (`onSelect`; `asChild` for a Link), DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuGroup: items are reached with Tab (no arrow keys)',
  '`popover`: Popover, PopoverTrigger, PopoverContent (align), PopoverClose',
  '`tabs`: Tabs (defaultValue; value and onValueChange on app pages), TabsList, TabsTrigger, TabsContent: TabsList and each TabsContent directly inside Tabs, one TabsContent per trigger with the same `value` (up to 8); arrow keys move between tabs',
  '`tooltip`: TooltipProvider, Tooltip, TooltipTrigger, TooltipContent',
  "`select`: Select (value, defaultValue, onValueChange, name), SelectTrigger, SelectValue (placeholder), SelectContent, SelectItem: the browser's own select",
  '`checkbox`, `switch`: Checkbox, Switch (checked, defaultChecked, onCheckedChange)',
  '`carousel`: Carousel, CarouselContent, CarouselItem (`basis-full md:basis-1/2`), CarouselPrevious, CarouselNext: scroll snap; the arrows show on app pages, people swipe on static ones',
  "`sonner`: Toaster (once, in an app page's layout) and toast('Saved'), toast.success, toast.error: app pages only",
] as const;
