import type { ReactNode } from 'react';
import { type ExternalToast, toast as sonner } from 'sonner';

/** A toast's id is its text, so the same message (a double click, two requests failing the same way) replaces
 * itself instead of stacking. Pass an explicit `id` to override. */
function withId(message: ReactNode, data?: ExternalToast): ExternalToast | undefined {
  return typeof message === 'string' ? { id: message, ...data } : data;
}

/** App-wide toasts: deduplicated by message. Import this, not `sonner`. */
export const toast = Object.assign(
  (message: ReactNode, data?: ExternalToast) => sonner(message, withId(message, data)),
  {
    success: (message: ReactNode, data?: ExternalToast) =>
      sonner.success(message, withId(message, data)),
    error: (message: ReactNode, data?: ExternalToast) =>
      sonner.error(message, withId(message, data)),
    info: (message: ReactNode, data?: ExternalToast) => sonner.info(message, withId(message, data)),
    warning: (message: ReactNode, data?: ExternalToast) =>
      sonner.warning(message, withId(message, data)),
    dismiss: sonner.dismiss,
  },
);
