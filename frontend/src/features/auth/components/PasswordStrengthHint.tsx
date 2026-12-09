import { PASSWORD_MIN_LENGTH } from '@repo/shared';
import { cn } from '@/lib/utils';
import { type PasswordStrength, scorePassword } from '../password-strength';

const copy: Record<PasswordStrength, { label: string; filled: number; tone: string }> = {
  'too-short': {
    label: `Use at least ${PASSWORD_MIN_LENGTH} characters`,
    filled: 0,
    tone: 'bg-muted-foreground',
  },
  weak: { label: 'Weak: try a longer phrase', filled: 1, tone: 'bg-destructive' },
  okay: { label: 'Okay: longer is even better', filled: 2, tone: 'bg-warning' },
  strong: { label: 'Strong password', filled: 3, tone: 'bg-success' },
};

export function PasswordStrengthHint({ id, password }: { id: string; password: string }) {
  const { label, filled, tone } = copy[scorePassword(password)];

  return (
    <div id={id} className="flex items-center gap-3">
      <div aria-hidden className="flex flex-1 gap-1">
        {[1, 2, 3].map((segment) => (
          <span
            key={segment}
            className={cn('h-1 flex-1 rounded-full bg-muted', segment <= filled && tone)}
          />
        ))}
      </div>
      <span className="text-xs text-muted-foreground" aria-live="polite">
        {label}
      </span>
    </div>
  );
}
