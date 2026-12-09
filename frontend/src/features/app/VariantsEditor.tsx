import type { OwnerRecord } from '@repo/shared/app';
import { Plus, X } from 'lucide-react';
import { HelpTip } from '@/components/common/HelpTip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { moneyInput, parseMoney } from './money';

/** DYNAMIC-SITES-PLAN DY3.1: a product's options ("Size: S, M, L") and one variant per combination. */

const MAX_OPTIONS = 3;
const MAX_VALUES = 30;
const MAX_VARIANTS = 100;

export interface OptionRow {
  name: string;
  /** Comma-separated while editing. */
  values: string;
}

export interface VariantEdit {
  price: string;
  stock: string;
  active: boolean;
}

export interface VariantRow extends VariantEdit {
  key: string;
  label: string;
  options: Record<string, string>;
  /** Set for a variant that already exists. */
  id: string | null;
}

const NEW_EDIT: VariantEdit = { price: '', stock: '', active: true };

export function parsedOptions(rows: OptionRow[]): { name: string; values: string[] }[] {
  return rows
    .map((row) => ({
      name: row.name.trim(),
      values: [
        ...new Set(
          row.values
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ].slice(0, MAX_VALUES),
    }))
    .filter((option) => option.name && option.values.length > 0);
}

/** Every combination, in the options' order (capped). */
function combinations(options: { name: string; values: string[] }[]): Record<string, string>[] {
  let result: Record<string, string>[] = options.length ? [{}] : [];
  for (const option of options) {
    const next: Record<string, string>[] = [];
    for (const combo of result) {
      for (const value of option.values) {
        next.push(Object.fromEntries([...Object.entries(combo), [option.name, value]]));
      }
    }
    result = next.slice(0, MAX_VARIANTS);
  }
  return result;
}

export function variantKey(options: { name: string }[], chosen: Record<string, string>): string {
  return options.map((option) => chosen[option.name] ?? '').join(' / ');
}

export function toOptionRows(product: OwnerRecord | null): OptionRow[] {
  const options = Array.isArray(product?.options)
    ? (product.options as { name: string; values: string[] }[])
    : [];
  return options.map((option) => ({ name: option.name, values: option.values.join(', ') }));
}

/** The saved variants' edits, keyed like the rows. */
export function toVariantEdits(
  rows: OptionRow[],
  variants: OwnerRecord[],
): Record<string, VariantEdit & { id: string }> {
  const options = parsedOptions(rows);
  return Object.fromEntries(
    variants.map((variant) => {
      const chosen = (variant.options ?? {}) as Record<string, string>;
      return [
        variantKey(options, chosen),
        {
          id: variant.id,
          price: moneyInput(typeof variant.price === 'number' ? variant.price : null),
          stock: typeof variant.stock === 'number' ? String(variant.stock) : '',
          active: variant.active !== false,
        },
      ];
    }),
  );
}

export function variantRows(
  rows: OptionRow[],
  edits: Record<string, VariantEdit & { id?: string }>,
): VariantRow[] {
  const options = parsedOptions(rows);
  return combinations(options).map((chosen) => {
    const key = variantKey(options, chosen);
    const edit = edits[key];
    return {
      key,
      label: key,
      options: chosen,
      id: edit?.id ?? null,
      price: edit?.price ?? NEW_EDIT.price,
      stock: edit?.stock ?? NEW_EDIT.stock,
      active: edit?.active ?? NEW_EDIT.active,
    };
  });
}

/** Problems the owner can fix before saving, by row key. */
export function variantProblems(rows: VariantRow[]): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const row of rows) {
    if (row.price.trim() && parseMoney(row.price) === null) {
      problems[row.key] = 'Use a price like 12.50';
    }
    const stock = row.stock.trim() === '' ? null : Number(row.stock);
    if (stock !== null && (!Number.isInteger(stock) || stock < 0)) {
      problems[row.key] = 'Stock is a whole number, or empty';
    }
  }
  return problems;
}

export function variantValues(row: VariantRow, productId: string): Record<string, unknown> {
  return {
    product: productId,
    options: row.options,
    price: row.price.trim() ? parseMoney(row.price) : null,
    stock: row.stock.trim() === '' ? null : Number(row.stock),
    active: row.active,
  };
}

interface VariantsEditorProps {
  options: OptionRow[];
  onOptionsChange: (rows: OptionRow[]) => void;
  rows: VariantRow[];
  onRowChange: (key: string, edit: VariantEdit) => void;
  problems: Record<string, string>;
}

export function VariantsEditor({
  options,
  onOptionsChange,
  rows,
  onRowChange,
  problems,
}: VariantsEditorProps) {
  const setOption = (index: number, patch: Partial<OptionRow>) =>
    onOptionsChange(options.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="flex flex-col gap-3">
      <span className="flex items-center gap-1.5">
        <span className="text-sm font-medium">Options</span>
        <HelpTip label="Options">
          Like Size: S, M, L. Each combination gets its own price and stock. An empty price uses the
          product&apos;s price, an empty stock isn&apos;t tracked, and unticking one stops selling
          it.
        </HelpTip>
      </span>
      {options.map((row, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows have no id; they're edited in place
        <div key={index} className="flex items-start gap-2">
          <Input
            aria-label="Option name"
            placeholder="Size"
            value={row.name}
            maxLength={40}
            onChange={(event) => setOption(index, { name: event.target.value })}
            className="w-28 shrink-0"
          />
          <Input
            aria-label={`${row.name || 'Option'} values`}
            placeholder="S, M, L"
            value={row.values}
            onChange={(event) => setOption(index, { values: event.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Remove option"
            onClick={() => onOptionsChange(options.filter((_, at) => at !== index))}
          >
            <X aria-hidden />
          </Button>
        </div>
      ))}
      {options.length < MAX_OPTIONS && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => onOptionsChange([...options, { name: '', values: '' }])}
        >
          <Plus aria-hidden /> Add an option
        </Button>
      )}

      {rows.length > 0 && (
        <div className="overflow-hidden rounded-xl border">
          <div className="grid grid-cols-[1fr_5rem_4.5rem_2.5rem] gap-2 border-b bg-mist/50 px-3 py-1.5 text-xs text-muted-foreground">
            <span>Variant</span>
            <span>Price</span>
            <span>Stock</span>
            <span className="sr-only">For sale</span>
          </div>
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={row.key} className="flex flex-col gap-1 px-3 py-1.5">
                <div className="grid grid-cols-[1fr_5rem_4.5rem_2.5rem] items-center gap-2">
                  <span className="truncate text-sm">{row.label}</span>
                  <Input
                    aria-label={`${row.label} price`}
                    inputMode="decimal"
                    placeholder="Same"
                    value={row.price}
                    onChange={(event) =>
                      onRowChange(row.key, { ...row, price: event.target.value })
                    }
                    className="h-8 px-2"
                  />
                  <Input
                    aria-label={`${row.label} stock`}
                    inputMode="numeric"
                    placeholder="Any"
                    value={row.stock}
                    onChange={(event) =>
                      onRowChange(row.key, { ...row, stock: event.target.value })
                    }
                    className="h-8 px-2"
                  />
                  <input
                    type="checkbox"
                    aria-label={`${row.label} for sale`}
                    checked={row.active}
                    onChange={(event) =>
                      onRowChange(row.key, { ...row, active: event.target.checked })
                    }
                    className="size-4 justify-self-center accent-primary"
                  />
                </div>
                {problems[row.key] && (
                  <span className="text-xs text-destructive">{problems[row.key]}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
