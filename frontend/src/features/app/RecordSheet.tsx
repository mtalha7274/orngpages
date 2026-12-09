import {
  APP_FILE_URL_RE,
  type AppCollectionSummary,
  type OwnerRecord,
  type RecordProblemDetail,
} from '@repo/shared/app';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Trash2, X } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { HelpTip } from '@/components/common/HelpTip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { uploadImage, validateImageFile } from '@/features/assets/upload';
import { SideSheet } from '@/components/common/SideSheet';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  appKeys,
  createRecords,
  type DataEnv,
  deleteRecords,
  recordsQuery,
  updateRecords,
} from './api';
import { asDataUrl, fetchFile } from './files-api';
import { formatMoney, moneyInput, parseMoney } from './money';
import { Switch, undoToast } from './ProductSheet';

type FieldSpec = AppCollectionSummary['fields'][string];

/** A field without a label of its own, readable: `ownerId` → "Owner id", `first_name` → "First name". */
function fieldLabel(name: string, field: FieldSpec): string {
  if (field.label) return field.label;
  const words = name
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[_-]+/g, ' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
/** What the form holds per field: text for inputs, a list for images and multi-selects, a flag for switches. */
type DraftValue = string | string[] | boolean;

/** Field types the form edits; others (json, geo) keep their values untouched. */
const EDITABLE = new Set([
  'text',
  'longText',
  'markdown',
  'integer',
  'number',
  'money',
  'boolean',
  'date',
  'time',
  'datetime',
  'select',
  'multiSelect',
  'email',
  'phone',
  'url',
  'slug',
  'stock',
  'relation',
  'image',
  'images',
]);

function toDraftValue(field: FieldSpec, value: unknown): DraftValue {
  switch (field.type) {
    case 'boolean':
      return value === true;
    case 'money':
      return moneyInput(typeof value === 'number' ? value : null);
    case 'integer':
    case 'number':
    case 'stock':
      return typeof value === 'number' ? String(value) : '';
    case 'images':
    case 'multiSelect':
      return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
    case 'relation':
      if (field.many) {
        return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
      }
      return typeof value === 'string' ? value : '';
    case 'datetime':
      // `datetime-local` wants local time without the zone.
      return typeof value === 'string' && value
        ? new Date(new Date(value).getTime() - new Date().getTimezoneOffset() * 60_000)
            .toISOString()
            .slice(0, 16)
        : '';
    default:
      return typeof value === 'string' ? value : '';
  }
}

function toValue(field: FieldSpec, draft: DraftValue): { value: unknown; problem?: string } {
  if (typeof draft === 'boolean' || Array.isArray(draft)) {
    return { value: draft };
  }
  const text = draft.trim();
  if (text === '') {
    return field.required ? { value: null, problem: 'Required' } : { value: null };
  }
  switch (field.type) {
    case 'money': {
      const cents = parseMoney(text);
      return cents === null ? { value: null, problem: 'Use a price like 12.50' } : { value: cents };
    }
    case 'integer':
    case 'stock': {
      const number = Number(text);
      return Number.isInteger(number)
        ? { value: number }
        : { value: null, problem: 'A whole number' };
    }
    case 'number': {
      const number = Number(text);
      return Number.isFinite(number) ? { value: number } : { value: null, problem: 'A number' };
    }
    case 'datetime':
      return { value: new Date(text).toISOString() };
    default:
      return { value: text };
  }
}

/** A field's type in plain words, behind the question mark beside its name. */
function typeLabel(field: FieldSpec, tableLabel: (name: string) => string): string {
  switch (field.type) {
    case 'longText':
    case 'markdown':
      return 'Long text';
    case 'integer':
      return 'Whole number';
    case 'money':
      return 'Price';
    case 'boolean':
      return 'Yes or no';
    case 'datetime':
      return 'Date and time';
    case 'select':
      return 'One of a list';
    case 'multiSelect':
      return 'Several of a list';
    case 'url':
      return 'Link';
    case 'slug':
      return 'Web address';
    case 'relation':
      return field.to ? `From ${tableLabel(field.to)}` : 'Link to a row';
    case 'image':
      return 'Photo';
    case 'images':
      return 'Photos';
    default:
      return field.type.charAt(0).toUpperCase() + field.type.slice(1);
  }
}

/** One field as a row: its name on the left (its type, whether it's needed and any hint behind a question mark),
 * the input on the right (stacked on a narrow sheet). Only a problem shows under the input. */
function FieldRow({
  label,
  details,
  error,
  children,
}: {
  label: string;
  details?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2 py-4 @md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @md:gap-6">
      <div className="flex min-w-0 items-center gap-1.5 self-start @md:pt-2">
        <span className="truncate text-sm font-medium">{label}</span>
        {details && <HelpTip label={label}>{details}</HelpTip>}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        {children}
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
    </div>
  );
}

/** Types the input already shows (a text box, a switch): naming them adds nothing. */
const PLAIN_TYPES = new Set(['text', 'longText', 'markdown', 'boolean']);

/** What the question mark beside a field says: its type when the input doesn't show it, whether it's needed, then
 * its own hint. Nothing to say, no question mark. */
function fieldDetails(
  field: FieldSpec,
  type: string,
  ...more: (string | false | undefined)[]
): string | undefined {
  const parts = [PLAIN_TYPES.has(field.type) ? undefined : type, ...more].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length
    ? parts.map((part) => (/[.!?]$/.test(part) ? part : `${part}.`)).join(' ')
    : undefined;
}

/** A photo a visitor uploaded in the app (`/_api/v1/files/…`) is served by the site, not the dashboard: it's fetched
 * with the owner's token instead. */
function RecordImage({ projectId, env, src }: { projectId: string; env: DataEnv; src: string }) {
  const fileId = APP_FILE_URL_RE.test(src) ? src.split('/').at(-1)! : null;
  const upload = useQuery({
    queryKey: ['projects', projectId, 'app', 'files', env, fileId, 'preview'],
    queryFn: async ({ signal }) => asDataUrl(await fetchFile(projectId, env, fileId!, signal)),
    enabled: fileId !== null,
    staleTime: Infinity,
  });
  const shown = fileId ? upload.data : src;
  return shown ? (
    <img src={shown} alt="" className="size-full object-cover" />
  ) : (
    <span aria-hidden className="block size-full animate-pulse bg-foreground/[0.05]" />
  );
}

function Images({
  projectId,
  env,
  images,
  max,
  onChange,
}: {
  projectId: string;
  env: DataEnv;
  images: string[];
  max: number;
  onChange: (images: string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const add = async (files: FileList | null) => {
    if (!files) {
      return;
    }
    setUploading(true);
    const next = [...images];
    try {
      for (const file of Array.from(files).slice(0, max - images.length)) {
        const problem = validateImageFile(file, 'UPLOAD');
        if (problem) {
          toast.error(problem);
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- one upload at a time keeps the order
        const asset = await uploadImage(projectId, file, 'UPLOAD');
        if (asset.url) {
          next.push(asset.url);
          onChange([...next]);
        }
      }
    } catch (error) {
      toast.error(isApiError(error) ? error.message : "That image didn't upload.");
    } finally {
      setUploading(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {images.length > 0 && (
        <ul className="grid grid-cols-4 gap-2">
          {images.map((src) => (
            <li key={src} className="relative aspect-square overflow-hidden rounded-lg bg-mist">
              <RecordImage projectId={projectId} env={env} src={src} />
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => onChange(images.filter((image) => image !== src))}
                className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5 shadow-sm"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {images.length < max && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => input.current?.click()}
          >
            <ImagePlus aria-hidden /> {uploading ? 'Uploading…' : 'Add photo'}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple={max > 1}
            hidden
            onChange={(event) => {
              void add(event.target.files);
              event.target.value = '';
            }}
          />
        </div>
      )}
    </div>
  );
}

function Chips({
  options,
  selected,
  onChange,
}: {
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => {
        const on = selected.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() =>
              onChange(
                on
                  ? selected.filter((value) => value !== option.value)
                  : [...selected, option.value],
              )
            }
            className={cn(
              'rounded-full border px-3 py-1 text-xs transition-colors',
              on ? 'border-foreground bg-foreground text-background' : 'hover:bg-mist',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A relation picks from the related table's rows, named by their title field. */
function useRelationOptions(
  projectId: string,
  field: FieldSpec,
  titleOf: (to: string) => string | null,
) {
  const related = useQuery({
    ...recordsQuery(projectId, field.to ?? ''),
    enabled: field.type === 'relation' && Boolean(field.to),
  });
  const title = field.to ? titleOf(field.to) : null;
  return (related.data?.records ?? []).map((record) => ({
    value: record.id,
    label: title && typeof record[title] === 'string' ? record[title] : record.id,
  }));
}

function RelationInput({
  projectId,
  field,
  value,
  onChange,
  titleOf,
}: {
  projectId: string;
  field: FieldSpec;
  value: DraftValue;
  onChange: (value: DraftValue) => void;
  titleOf: (to: string) => string | null;
}) {
  const options = useRelationOptions(projectId, field, titleOf);
  if (field.many) {
    return <Chips options={options} selected={value as string[]} onChange={onChange} />;
  }
  return (
    <select
      value={value as string}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 rounded-md border bg-transparent px-3 text-sm"
    >
      <option value="">None</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

interface RecordSheetProps {
  projectId: string;
  table: AppCollectionSummary;
  /** Every table, so a relation can name its rows. */
  tables: AppCollectionSummary[];
  /** null: a new row. */
  record: OwnerRecord | null;
  /** Which data the row belongs to: the preview's test data or the live app's. */
  env?: DataEnv;
  /** For money shown as text (a field fixed after the row was added). */
  currency?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** A fixed field's value as the owner reads it. */
function fixedText(field: FieldSpec, value: unknown, currency: string): string {
  if (value === null || value === undefined || value === '') return '';
  if (field.type === 'money' && typeof value === 'number') return formatMoney(value, currency);
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'datetime' && typeof value === 'string')
    return new Date(value).toLocaleString();
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : JSON.stringify(value);
}

/**
 * BUILD-DEPTH-PLAN BD3.3: one row of any table, as a form built from its fields (a side sheet on desktop, a drawer on
 * phones). The parent remounts it on every open. Saving a sample makes it the owner's own.
 */
export function RecordSheet({
  projectId,
  table,
  tables,
  record,
  env = 'live',
  currency,
  open,
  onOpenChange,
}: RecordSheetProps) {
  const queryClient = useQueryClient();
  // What this form shows: a saved row's fixed fields as text, and fields asked only when adding (an order's product)
  // only then.
  const shown = Object.entries(table.fields).filter(([, field]) =>
    record ? !field.createOnly : field.readOnly !== 'always',
  );
  const isFixed = (field: FieldSpec) => Boolean(record && field.readOnly);
  const fields = shown.filter(([, field]) => EDITABLE.has(field.type) && !isFixed(field));
  const [draft, setDraft] = useState<Record<string, DraftValue>>(() =>
    Object.fromEntries(fields.map(([name, field]) => [name, toDraftValue(field, record?.[name])])),
  );
  const [problems, setProblems] = useState<Record<string, string>>({});
  const refresh = () => void queryClient.invalidateQueries({ queryKey: appKeys.all(projectId) });
  const titleOf = (to: string) => tables.find((entry) => entry.name === to)?.titleField ?? null;
  const labelOf = (to: string) => tables.find((entry) => entry.name === to)?.label ?? to;
  const noun = table.label.toLowerCase();
  // The sheet focuses its first focusable thing on open, which is now a field's question mark (its tip would pop
  // open). Focus the first field instead, as the form mounts, before the sheet looks.
  const focused = useRef(false);
  const focusFirstField = (form: HTMLFormElement | null) => {
    if (!form || focused.current) return;
    focused.current = true;
    const first = form.querySelector<HTMLElement>(
      'input:not([type="file"]):not([hidden]), textarea, select',
    );
    (first ?? form).focus();
  };

  const save = useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      record
        ? updateRecords(projectId, table.name, { changes: [{ id: record.id, values }] }, env)
        : createRecords(projectId, table.name, { records: [values] }, env),
    onSuccess: (result) => {
      refresh();
      onOpenChange(false);
      // A table without change sets (orders) has nothing to undo.
      if (result.changeSetId) {
        undoToast(projectId, record ? 'Saved' : 'Added', result.changeSetId, refresh);
      } else {
        toast(record ? 'Saved' : 'Added');
      }
    },
    onError: (error) => {
      const details = isApiError(error)
        ? (error.details as { problems?: RecordProblemDetail[] } | undefined)
        : undefined;
      if (details?.problems?.length) {
        setProblems(
          Object.fromEntries(details.problems.map((problem) => [problem.field, problem.message])),
        );
      } else {
        toast.error(isApiError(error) ? error.message : "That didn't save. Try again.");
      }
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteRecords(projectId, table.name, [record!.id], env),
    onSuccess: (result) => {
      refresh();
      onOpenChange(false);
      undoToast(projectId, 'Removed', result.changeSetId, refresh);
    },
    onError: () => toast.error("That couldn't be removed. Try again."),
  });

  const submit = () => {
    const values: Record<string, unknown> = {};
    const local: Record<string, string> = {};
    for (const [name, field] of fields) {
      // A new row's empty slug is made from its source field.
      if (field.type === 'slug' && draft[name] === '') {
        continue;
      }
      const { value, problem } = toValue(field, draft[name]!);
      values[name] = value;
      if (problem) {
        local[name] = problem;
      }
    }
    setProblems(local);
    if (Object.keys(local).length === 0) {
      save.mutate(values);
    }
  };

  const input = (name: string, field: FieldSpec) => {
    const value = draft[name]!;
    const set = (next: DraftValue) => setDraft((previous) => ({ ...previous, [name]: next }));
    switch (field.type) {
      case 'longText':
      case 'markdown':
        return (
          <Textarea
            value={value as string}
            rows={4}
            maxLength={field.max}
            onChange={(event) => set(event.target.value)}
          />
        );
      case 'boolean':
        return <Switch checked={value as boolean} onChange={set} label={fieldLabel(name, field)} />;
      case 'select':
        return (
          <select
            value={value as string}
            onChange={(event) => set(event.target.value)}
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
          >
            <option value="">None</option>
            {(field.options ?? []).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        );
      case 'multiSelect':
        return (
          <Chips
            options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
            selected={value as string[]}
            onChange={set}
          />
        );
      case 'relation':
        return (
          <RelationInput
            projectId={projectId}
            field={field}
            value={value}
            onChange={set}
            titleOf={titleOf}
          />
        );
      case 'image':
        return (
          <Images
            projectId={projectId}
            env={env}
            images={value ? [value as string] : []}
            max={1}
            onChange={(images) => set(images[0] ?? '')}
          />
        );
      case 'images':
        return (
          <Images
            projectId={projectId}
            env={env}
            images={value as string[]}
            max={field.max ?? 8}
            onChange={set}
          />
        );
      default:
        return (
          <Input
            value={value as string}
            maxLength={field.max}
            type={
              field.type === 'date'
                ? 'date'
                : field.type === 'time'
                  ? 'time'
                  : field.type === 'datetime'
                    ? 'datetime-local'
                    : field.type === 'email'
                      ? 'email'
                      : field.type === 'url'
                        ? 'url'
                        : 'text'
            }
            inputMode={
              field.type === 'money'
                ? 'decimal'
                : field.type === 'integer' || field.type === 'stock'
                  ? 'numeric'
                  : field.type === 'phone'
                    ? 'tel'
                    : undefined
            }
            placeholder={field.type === 'money' ? '0.00' : undefined}
            onChange={(event) => set(event.target.value)}
          />
        );
    }
  };

  return (
    <SideSheet
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={record ? `Edit ${noun}` : `Add to ${noun}`}
      // Only where it matters: data people make in the app is the preview's test data or the live app's.
      description={
        table.kind !== 'user-data'
          ? undefined
          : env === 'preview'
            ? 'Test data. It never goes live.'
            : 'Live data.'
      }
      footer={
        <>
          <Button type="submit" form="record-form" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : record ? 'Save' : 'Add'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {record && table.removable !== false && (
            <Button
              type="button"
              variant="ghost"
              className="ml-auto text-destructive hover:text-destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              <Trash2 aria-hidden /> Remove
            </Button>
          )}
        </>
      }
    >
      <form
        id="record-form"
        ref={focusFirstField}
        tabIndex={-1}
        className="@container flex flex-col divide-y divide-foreground/[0.07] outline-none"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {record?.sample && (
          <p className="mb-2 rounded-xl bg-foreground/[0.04] px-3 py-2 text-xs text-muted-foreground">
            A sample the AI added. Saving it makes it yours.
          </p>
        )}
        {shown.map(([name, field]) =>
          isFixed(field) ? (
            <FieldRow
              key={name}
              label={fieldLabel(name, field)}
              details={fieldDetails(field, typeLabel(field, labelOf), "Can't be changed here")}
            >
              <p className="text-sm whitespace-pre-wrap text-muted-foreground">
                {fixedText(field, record?.[name], currency ?? 'USD') || 'Not set'}
              </p>
            </FieldRow>
          ) : !EDITABLE.has(field.type) ? null : (
            <FieldRow
              key={name}
              label={fieldLabel(name, field)}
              details={fieldDetails(
                field,
                typeLabel(field, labelOf),
                field.required && 'Required',
                field.help ?? (field.type === 'slug' && 'Made from the name when empty'),
              )}
              error={problems[name]}
            >
              {input(name, field)}
            </FieldRow>
          ),
        )}
      </form>
    </SideSheet>
  );
}
