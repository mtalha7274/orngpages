import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useMeta } from '@/lib/meta';
import { Button, ErrorBox, Field, Input, Select, Textarea } from './ui';

export interface ActionField {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'select' | 'datetime-local' | 'email';
  options?: { value: string; label: string }[];
  defaultValue?: string;
  hint?: ReactNode;
  required?: boolean;
  step?: string;
  /** A select that fills other fields when it changes (a plan sets its credits and sites); they stay editable. */
  fills?: (value: string) => Record<string, string>;
}

export interface ActionConfig {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  /** Red button, and in prod the operator types `confirmText` to go ahead. */
  danger?: boolean;
  /** Always required, whatever the environment (deleting an account, a site). */
  confirmText?: string;
  fields?: ActionField[];
  /** Most actions need a reason for the audit log; a few (reads) don't. */
  reason?: boolean;
  submit: (values: Record<string, string>, reason: string) => Promise<unknown>;
  onDone?: (result: unknown) => void;
}

/** ADMIN-PLAN A5.2: every write goes through this: extra fields, a reason for the audit log (with the person's name,
 * since the login is shared), and type-to-confirm for destructive actions in prod. */
export function ActionDialog({
  config,
  onClose,
}: {
  config: ActionConfig | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const meta = useMeta();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');

  const mutation = useMutation({
    mutationFn: ({ values }: { values: Record<string, string> }) =>
      config!.submit(values, reason.trim()),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries();
      config?.onDone?.(result);
      onClose();
    },
  });

  const { reset } = mutation;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (config && !dialog.open) {
      setReason('');
      setTyped('');
      reset();
      dialog.showModal();
    } else if (!config && dialog.open) {
      dialog.close();
    }
  }, [config, reset]);

  const needsReason = config?.reason !== false;
  const confirmText =
    config?.confirmText ?? (config?.danger && meta?.appEnv === 'prod' ? 'CONFIRM' : undefined);
  // The reason is optional (you, 2026-12-07); type-to-confirm still guards destructive actions in production.
  const ready = !confirmText || typed.trim() === confirmText;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready) return;
    const data = new FormData(event.currentTarget);
    const values: Record<string, string> = {};
    for (const field of config?.fields ?? []) {
      const value = data.get(field.name);
      values[field.name] = typeof value === 'string' ? value : '';
    }
    mutation.mutate({ values });
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="border-line/70 bg-panel m-auto w-[min(32rem,calc(100vw-2rem))] rounded-[1.75rem] border p-0 text-ink shadow-elevated"
    >
      {config && (
        <form onSubmit={submit} className="flex flex-col gap-4 p-6">
          <div>
            <h2 className="text-xl font-bold">{config.title}</h2>
            {config.description && (
              <div className="mt-1 text-sm text-muted">{config.description}</div>
            )}
          </div>
          {config.fields?.map((field) => (
            <Field key={field.name} label={field.label} hint={field.hint}>
              {field.type === 'select' ? (
                <Select
                  name={field.name}
                  defaultValue={field.defaultValue}
                  options={field.options ?? []}
                  onChange={(event) => {
                    const form = event.currentTarget.form;
                    for (const [name, value] of Object.entries(
                      field.fills?.(event.currentTarget.value) ?? {},
                    )) {
                      const input = form?.elements.namedItem(name);
                      if (input instanceof HTMLInputElement) {
                        input.value = value;
                      }
                    }
                  }}
                />
              ) : (
                <Input
                  name={field.name}
                  type={field.type ?? 'text'}
                  step={field.step}
                  defaultValue={field.defaultValue}
                  required={field.required}
                />
              )}
            </Field>
          ))}
          {needsReason && (
            <Field
              label="Reason (optional)"
              hint="Saved in the audit log, e.g. “Sara: refund for a failed build”."
            >
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={2}
              />
            </Field>
          )}
          {confirmText && (
            <Field
              label={`Type ${confirmText} to confirm`}
              hint={meta?.appEnv === 'prod' ? 'This is the production database.' : undefined}
            >
              <Input value={typed} onChange={(event) => setTyped(event.target.value)} />
            </Field>
          )}
          {mutation.isError && <ErrorBox error={mutation.error} />}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={config.danger ? 'danger' : 'primary'}
              disabled={!ready || mutation.isPending}
            >
              {mutation.isPending ? 'Working…' : config.confirmLabel}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
