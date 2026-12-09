import type { ReactNode } from 'react';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';

interface FieldErrorLike {
  message?: string;
}

/** Accessible attributes to spread on the input inside a FormField. */
export function fieldAria(id: string, error?: FieldErrorLike, describedBy?: string) {
  const describedByIds = [describedBy, error ? `${id}-error` : undefined].filter(Boolean).join(' ');
  return {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedByIds || undefined,
  };
}

interface FormFieldProps {
  id: string;
  label: ReactNode;
  error?: FieldErrorLike;
  /** Replaces the error text, e.g. to include a link. */
  errorContent?: ReactNode;
  /** Rendered next to the label (e.g. "Forgot password?"). */
  labelAction?: ReactNode;
  /** Rendered between the input and the error. */
  hint?: ReactNode;
  children: ReactNode;
}

export function FormField({
  id,
  label,
  error,
  errorContent,
  labelAction,
  hint,
  children,
}: FormFieldProps) {
  return (
    <Field data-invalid={error ? true : undefined}>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {labelAction}
      </div>
      {children}
      {hint}
      {/* Reserve a line so an error appearing doesn't push the form around. */}
      <div className="min-h-5">
        <FieldError id={`${id}-error`} errors={error ? [error] : undefined}>
          {error ? errorContent : undefined}
        </FieldError>
      </div>
    </Field>
  );
}
