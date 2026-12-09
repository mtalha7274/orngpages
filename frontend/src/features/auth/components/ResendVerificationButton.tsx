import { useMutation } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { useCountdown } from '@/hooks/use-countdown';
import { heldPrompt } from '@/features/onboarding/start-from-prompt';
import { isApiError } from '@/lib/api/errors';
import { resendVerificationEmail } from '../api';

const COOLDOWN_SECONDS = 60;

export function ResendVerificationButton({ email, next }: { email: string; next?: string }) {
  const cooldown = useCountdown();
  const mutation = useMutation({
    // A description typed on the landing page since signing up replaces the saved one.
    mutationFn: () =>
      resendVerificationEmail({
        email,
        prompt: next ? undefined : (heldPrompt() ?? undefined),
        next,
      }),
    meta: { suppressErrorToast: true },
    onSuccess: () => {
      cooldown.start(COOLDOWN_SECONDS);
      toast.success(`We've sent a new link to ${email}.`);
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 429) {
        cooldown.start(error.retryAfterSeconds ?? COOLDOWN_SECONDS);
        // SIGNUP-ABUSE-PLAN S6.3: the cooldown, or the hourly cap; the server says which.
        toast.error(error.message);
      } else {
        toast.error(
          isApiError(error) ? error.message : "We couldn't send the email. Please try again.",
        );
      }
    },
  });

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      disabled={mutation.isPending || cooldown.remaining > 0}
      onClick={() => mutation.mutate()}
    >
      {cooldown.remaining > 0 ? `Resend in ${cooldown.remaining}s` : 'Resend email'}
    </Button>
  );
}
