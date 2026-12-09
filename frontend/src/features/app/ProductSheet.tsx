import type { OwnerRecord, RecordProblemDetail } from '@repo/shared/app';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ImagePlus, Link2, Trash2, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { HelpTip } from '@/components/common/HelpTip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SideSheet } from '@/components/common/SideSheet';
import { uploadImage, validateImageFile } from '@/features/assets/upload';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { appKeys, createRecords, deleteRecords, revertChange, updateRecords } from './api';
import { moneyInput, parseMoney } from './money';
import {
  type OptionRow,
  parsedOptions,
  toOptionRows,
  toVariantEdits,
  type VariantEdit,
  variantProblems,
  variantRows,
  VariantsEditor,
  variantValues,
} from './VariantsEditor';

export interface Category {
  id: string;
  name: string;
}

interface Draft {
  name: string;
  price: string;
  compareAtPrice: string;
  stock: string;
  description: string;
  images: string[];
  category: string;
  sku: string;
  active: boolean;
  featured: boolean;
  cost: string;
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown) => (typeof value === 'number' ? value : null);

function toDraft(product: OwnerRecord | null): Draft {
  return {
    name: textOf(product?.name),
    price: moneyInput(numberOf(product?.price)),
    compareAtPrice: moneyInput(numberOf(product?.compareAtPrice)),
    stock: numberOf(product?.stock) === null ? '' : String(product!.stock),
    description: textOf(product?.description),
    images: Array.isArray(product?.images) ? (product.images as string[]) : [],
    category: textOf(product?.category),
    sku: textOf(product?.sku),
    active: product ? product.active !== false : true,
    featured: product?.featured === true,
    cost: moneyInput(numberOf(product?.cost)),
  };
}

/** The values the API takes; problems the owner can fix before sending. */
function toValues(draft: Draft): {
  values: Record<string, unknown>;
  problems: Record<string, string>;
} {
  const problems: Record<string, string> = {};
  const money = (field: keyof Draft, text: string, required = false) => {
    if (text.trim() === '') {
      if (required) {
        problems[field] = 'Add a price';
      }
      return null;
    }
    const cents = parseMoney(text);
    if (cents === null) {
      problems[field] = 'Use a price like 12.50';
    }
    return cents;
  };
  const stock = draft.stock.trim() === '' ? null : Number(draft.stock);
  if (stock !== null && (!Number.isInteger(stock) || stock < 0)) {
    problems.stock = 'A whole number, or empty to not track stock';
  }
  if (draft.name.trim() === '') {
    problems.name = 'Add a name';
  }
  return {
    values: {
      name: draft.name.trim(),
      price: money('price', draft.price, true),
      compareAtPrice: money('compareAtPrice', draft.compareAtPrice),
      stock,
      description: draft.description.trim() || null,
      images: draft.images,
      category: draft.category || null,
      sku: draft.sku.trim() || null,
      active: draft.active,
      featured: draft.featured,
      cost: money('cost', draft.cost),
    },
    problems,
  };
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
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
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50',
        checked ? 'bg-signature' : 'bg-foreground/15',
      )}
    >
      <span
        className={cn(
          'inline-block size-4 rounded-full bg-background shadow-sm transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

/** A label above its field; what it means sits behind a question mark beside the label, and a problem shows below. */
function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {help && <HelpTip label={label}>{help}</HelpTip>}
      </span>
      {children(id)}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

/** Undo after a save, as a toast action (the same change set the AI's Undo uses). */
export function undoToast(
  projectId: string,
  message: string,
  changeSetId: string,
  onDone: () => void,
) {
  toast(message, {
    action: {
      label: 'Undo',
      onClick: () =>
        void revertChange(projectId, changeSetId).then(
          () => {
            onDone();
            return toast('Undone');
          },
          () => toast.error("That couldn't be undone."),
        ),
    },
  });
}

const NO_VARIANTS: OwnerRecord[] = [];

interface ProductSheetProps {
  projectId: string;
  /** null: a new product. */
  product: OwnerRecord | null;
  categories: Category[];
  /** DY3.1: the store has variants (options on products); then these are this product's. */
  variantsEnabled?: boolean;
  variants?: OwnerRecord[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** DYNAMIC-SITES-PLAN §18.1: a product's details. A side sheet on desktop, a drawer on phones. The parent remounts it
 * (a new `key`) on every open, so it starts from the product it shows. */
export function ProductSheet({
  projectId,
  product,
  categories,
  variantsEnabled = false,
  variants = NO_VARIANTS,
  open,
  onOpenChange,
}: ProductSheetProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => toDraft(product));
  const [optionRows, setOptionRows] = useState<OptionRow[]>(() => toOptionRows(product));
  const [variantEdits, setVariantEdits] = useState<Record<string, VariantEdit & { id?: string }>>(
    () => toVariantEdits(toOptionRows(product), variants),
  );
  const rows = variantRows(optionRows, variantEdits);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  // The rarer details (was price, options, featured, SKU, cost) wait one click away, unless this product uses them.
  const [moreOpen, setMoreOpen] = useState(() => {
    const start = toDraft(product);
    return Boolean(
      start.compareAtPrice ||
      start.sku ||
      start.cost ||
      start.featured ||
      toOptionRows(product).length > 0,
    );
  });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: appKeys.all(projectId) });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  /** DY3.1: variants follow the options: new combinations are added, changed ones saved, dropped ones removed. */
  const syncVariants = async (productId: string) => {
    const keep = new Set(rows.map((row) => row.id).filter(Boolean));
    const create = rows.filter((row) => !row.id).map((row) => variantValues(row, productId));
    const update = rows
      .filter((row) => row.id)
      .map((row) => ({ id: row.id!, values: variantValues(row, productId) }));
    const remove = variants.filter((variant) => !keep.has(variant.id)).map((variant) => variant.id);
    if (remove.length) {
      await deleteRecords(projectId, 'variants', remove);
    }
    if (create.length) {
      await createRecords(projectId, 'variants', { records: create });
    }
    if (update.length) {
      await updateRecords(projectId, 'variants', { changes: update });
    }
  };

  const save = useMutation({
    mutationFn: async (values: Record<string, unknown>) => {
      const result = product
        ? await updateRecords(projectId, 'products', { changes: [{ id: product.id, values }] })
        : await createRecords(projectId, 'products', { records: [values] });
      if (variantsEnabled) {
        await syncVariants(product?.id ?? result.records[0]!.id);
      }
      return result;
    },
    onSuccess: (result) => {
      refresh();
      onOpenChange(false);
      undoToast(
        projectId,
        product ? 'Product saved' : 'Product added',
        result.changeSetId,
        refresh,
      );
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
    mutationFn: () => deleteRecords(projectId, 'products', [product!.id]),
    onSuccess: (result) => {
      refresh();
      onOpenChange(false);
      undoToast(projectId, 'Product removed', result.changeSetId, refresh);
    },
    onError: () => toast.error("That couldn't be removed. Try again."),
  });

  const rowProblems = variantProblems(rows);
  const submit = () => {
    const { values, problems: local } = toValues(draft);
    setProblems(local);
    if (local.compareAtPrice || local.cost || Object.keys(rowProblems).length > 0) {
      setMoreOpen(true);
    }
    if (Object.keys(local).length === 0 && Object.keys(rowProblems).length === 0) {
      save.mutate(variantsEnabled ? { ...values, options: parsedOptions(optionRows) } : values);
    }
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) {
      return;
    }
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, 8 - draft.images.length)) {
        const problem = validateImageFile(file, 'UPLOAD');
        if (problem) {
          toast.error(problem);
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- one upload at a time keeps the order
        const asset = await uploadImage(projectId, file, 'UPLOAD');
        if (asset.url) {
          setDraft((previous) => ({ ...previous, images: [...previous.images, asset.url!] }));
        }
      }
    } catch (error) {
      toast.error(isApiError(error) ? error.message : "That image didn't upload.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <SideSheet
      open={open}
      onOpenChange={onOpenChange}
      title={product ? textOf(product.name) || 'Edit product' : 'Add a product'}
      footer={
        <>
          <Button type="submit" form="product-form" disabled={save.isPending || uploading}>
            {save.isPending ? 'Saving…' : product ? 'Save' : 'Add'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {product && (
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
        id="product-form"
        className="flex flex-col gap-5 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {product?.sample && (
          <p className="rounded-xl bg-mist px-3 py-2 text-xs text-muted-foreground">
            A sample the AI added. Saving it makes it yours.
          </p>
        )}
        <Field label="Name" error={problems.name}>
          {(id) => (
            <Input
              id={id}
              value={draft.name}
              onChange={(event) => set('name', event.target.value)}
              maxLength={120}
            />
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Price" error={problems.price}>
            {(id) => (
              <Input
                id={id}
                inputMode="decimal"
                value={draft.price}
                onChange={(event) => set('price', event.target.value)}
                placeholder="0.00"
              />
            )}
          </Field>
          {rows.length === 0 && (
            <Field
              label="In stock"
              help="How many you have. Leave it empty to not track stock."
              error={problems.stock}
            >
              {(id) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  value={draft.stock}
                  onChange={(event) => set('stock', event.target.value)}
                />
              )}
            </Field>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Photos</span>
          {draft.images.length > 0 && (
            <ul className="grid grid-cols-4 gap-2">
              {draft.images.map((src) => (
                <li
                  key={src}
                  className="group relative aspect-square overflow-hidden rounded-lg bg-mist"
                >
                  <img src={src} alt="" className="size-full object-cover" />
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() =>
                      set(
                        'images',
                        draft.images.filter((image) => image !== src),
                      )
                    }
                    className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5 shadow-sm"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {draft.images.length < 8 && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus aria-hidden /> {uploading ? 'Uploading…' : 'Upload'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLinkOpen((value) => !value)}
              >
                <Link2 aria-hidden /> Paste a link
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(event) => {
                  void addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </div>
          )}
          {linkOpen && (
            <div className="flex gap-2">
              <Input
                value={link}
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://images.pexels.com/…"
                aria-label="Image link"
              />
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (/^https:\/\/\S+$/.test(link.trim())) {
                    set('images', [...draft.images, link.trim()]);
                    setLink('');
                    setLinkOpen(false);
                  }
                }}
              >
                Add
              </Button>
            </div>
          )}
          {problems.images && <span className="text-xs text-destructive">{problems.images}</span>}
        </div>

        <Field
          label="Description"
          help="Short paragraphs work best. **Bold** and lists work too."
          error={problems.description}
        >
          {(id) => (
            <Textarea
              id={id}
              rows={4}
              value={draft.description}
              onChange={(event) => set('description', event.target.value)}
              maxLength={5000}
            />
          )}
        </Field>

        {categories.length > 0 && (
          <Field label="Category" error={problems.category}>
            {(id) => (
              <select
                id={id}
                value={draft.category}
                onChange={(event) => set('category', event.target.value)}
                className="h-9 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">None</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}

        <div className="flex items-center justify-between gap-3 rounded-xl border border-separator px-3 py-2.5">
          <span className="text-sm">Show in the shop</span>
          <Switch
            checked={draft.active}
            onChange={(value) => set('active', value)}
            label="Show in the shop"
          />
        </div>

        <div className="flex flex-col">
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="product-more"
            onClick={() => setMoreOpen((value) => !value)}
            className="flex w-fit items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            More options
            <ChevronDown
              aria-hidden
              className={cn('size-4 transition-transform duration-200', moreOpen && 'rotate-180')}
            />
          </button>
          {moreOpen && (
            <div
              id="product-more"
              className="flex animate-in flex-col gap-5 pt-4 duration-200 fade-in-0 slide-in-from-top-1"
            >
              <div className="grid grid-cols-3 gap-3">
                <Field
                  label="Was"
                  help="An old price, shown crossed out beside the price."
                  error={problems.compareAtPrice}
                >
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="decimal"
                      value={draft.compareAtPrice}
                      onChange={(event) => set('compareAtPrice', event.target.value)}
                    />
                  )}
                </Field>
                <Field
                  label="Cost"
                  help="What it costs you. Only you see it."
                  error={problems.cost}
                >
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="decimal"
                      value={draft.cost}
                      onChange={(event) => set('cost', event.target.value)}
                    />
                  )}
                </Field>
                <Field label="SKU" help="Your own product code. Optional." error={problems.sku}>
                  {(id) => (
                    <Input
                      id={id}
                      value={draft.sku}
                      onChange={(event) => set('sku', event.target.value)}
                      maxLength={60}
                    />
                  )}
                </Field>
              </div>

              {variantsEnabled && (
                <VariantsEditor
                  options={optionRows}
                  onOptionsChange={setOptionRows}
                  rows={rows}
                  problems={rowProblems}
                  onRowChange={(key, edit) =>
                    setVariantEdits((previous) => ({
                      ...previous,
                      [key]: { ...previous[key], ...edit },
                    }))
                  }
                />
              )}

              <div className="flex items-center justify-between gap-3 rounded-xl border border-separator px-3 py-2.5">
                <span className="flex items-center gap-1.5 text-sm">
                  Featured
                  <HelpTip label="Featured">
                    Shown first where your site highlights products.
                  </HelpTip>
                </span>
                <Switch
                  checked={draft.featured}
                  onChange={(value) => set('featured', value)}
                  label="Featured"
                />
              </div>
            </div>
          )}
        </div>
      </form>
    </SideSheet>
  );
}
