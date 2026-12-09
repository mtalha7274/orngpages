import type { ApprovalData } from '@repo/shared/agent';
import { Check, ShieldQuestion } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

/**
 * A risky action waiting for the owner's go-ahead (A8.3.4): publish, remove a section, a big redesign. PRODUCT-REVIEW
 * §2.7: asked in the dock above the message field, like every other question; `ApprovalRecord` is what stays in the
 * conversation.
 */
export function ApprovalAsk({
  data,
  onAnswer,
}: {
  data: ApprovalData;
  onAnswer: (approved: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState<boolean | null>(null);
  const answer = async (approved: boolean) => {
    setPending(approved);
    try {
      await onAnswer(approved);
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="flex flex-col gap-3 px-2 pt-1.5 pb-1">
      <div className="flex items-start gap-2.5">
        <ShieldQuestion aria-hidden className="mt-0.5 size-5 shrink-0 text-slate" />
        <div className="flex flex-col gap-1">
          <p className="text-[0.9375rem] font-medium">{data.title}</p>
          {data.body && <p className="text-sm text-muted-foreground">{data.body}</p>}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending !== null}
          onClick={() => void answer(false)}
        >
          {data.cancelLabel}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={pending !== null}
          onClick={() => void answer(true)}
        >
          {data.confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/** What stays in the conversation: the question, and the answer once given. */
export function ApprovalRecord({ data }: { data: ApprovalData }) {
  return (
    <div className="flex w-full flex-col gap-1 px-1 text-sm">
      <p className="text-muted-foreground">{data.title}</p>
      {data.answer !== null && (
        <p className="flex items-center gap-1.5 font-medium">
          <Check aria-hidden className="size-3.5 text-success" />
          {data.answer === 'approved' ? data.confirmLabel : data.cancelLabel}
        </p>
      )}
    </div>
  );
}
