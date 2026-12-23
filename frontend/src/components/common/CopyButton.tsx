import { Check, Copy } from 'lucide-react';
import { type ComponentProps, useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Copies text with the async Clipboard API, falling back to execCommand for insecure contexts. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied or unsupported: try the legacy path below.
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

/** The copy icon turns into a tick when copied, and back: one spins and shrinks away as the other pops in. */
function CopyIcon({ copied, tickClassName }: { copied: boolean; tickClassName?: string }) {
  // `!`: the button's own svg transition only moves transforms; this one fades too.
  const swap =
    'col-start-1 row-start-1 transition-[opacity,scale,rotate]! motion-reduce:transition-none!';
  return (
    <span aria-hidden className="grid place-items-center">
      <Copy className={cn(swap, copied ? 'scale-50 -rotate-90 opacity-0' : 'opacity-100')} />
      <Check
        className={cn(swap, tickClassName, copied ? 'opacity-100' : 'scale-50 rotate-90 opacity-0')}
      />
    </span>
  );
}

interface CopyButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick' | 'children'> {
  value: string;
  label?: string;
  copiedLabel?: string;
  /** Just the icon: `label` becomes the accessible name ("Copy project ID") instead of visible text. */
  iconOnly?: boolean;
  /** The text is on the clipboard. */
  onCopied?: () => void;
}

export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  variant = 'outline',
  size,
  iconOnly = false,
  onCopied,
  ...buttonProps
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const timer = copied ? setTimeout(() => setCopied(false), 2000) : undefined;
    return () => clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    if (await copyText(value)) {
      setCopied(true);
      onCopied?.();
    } else {
      toast.error("Couldn't copy automatically. Select the text and copy it instead.");
    }
  }

  if (iconOnly) {
    return (
      <Button
        type="button"
        variant="ghost"
        size={size ?? 'icon-xs'}
        aria-label={copied ? copiedLabel : label}
        title={label}
        onClick={() => void handleCopy()}
        {...buttonProps}
        className={cn('text-muted-foreground hover:text-foreground', buttonProps.className)}
      >
        <CopyIcon copied={copied} tickClassName="text-success" />
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size ?? 'sm'}
      onClick={() => void handleCopy()}
      {...buttonProps}
    >
      <CopyIcon copied={copied} />
      <span aria-live="polite">{copied ? copiedLabel : label}</span>
    </Button>
  );
}
