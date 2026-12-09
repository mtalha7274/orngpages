// The avatar is a composite icon, so a span with role="img" and a label is the right pattern (not <img>).
/* oxlint-disable jsx-a11y/prefer-tag-over-role */
import { cn } from '@/lib/utils';

export type AgentState = 'idle' | 'thinking' | 'typing';

interface AgentAvatarProps {
  state?: AgentState;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** `light` is for slate backgrounds. */
  tone?: 'slate' | 'light';
  className?: string;
}

const sizeClasses = {
  sm: 'size-7',
  md: 'size-9',
  lg: 'size-12',
  xl: 'size-24',
};

const stateLabels: Record<AgentState, string> = {
  idle: 'AI',
  thinking: 'The AI is thinking',
  typing: 'The AI is typing',
};

/** The AI is a soft slate blob with eyes: it breathes when idle, morphs and looks around while thinking, and
 * squints happily while typing. */
export function AgentAvatar({
  state = 'idle',
  size = 'md',
  tone = 'slate',
  className,
}: AgentAvatarProps) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)} data-state={state}>
      <span
        role="img"
        aria-label={stateLabels[state]}
        className={cn(
          'relative inline-flex shrink-0',
          sizeClasses[size],
          state === 'idle' && 'motion-safe:animate-breathe',
          state === 'typing' && 'motion-safe:animate-[breathe_0.9s_ease-in-out_infinite]',
        )}
      >
        {state === 'thinking' && (
          <span
            aria-hidden
            className="absolute -inset-[18%] rounded-full bg-pebble/50 motion-safe:animate-blob-fast"
          />
        )}
        <span
          aria-hidden
          className={cn(
            'absolute inset-0 [border-radius:58%_42%_48%_52%/52%_48%_52%_48%] shadow-[inset_-3px_-4px_0_rgb(0_0_0/0.14),inset_2px_3px_0_rgb(255_255_255/0.14)]',
            tone === 'light' ? 'bg-paper' : 'bg-primary',
            state === 'thinking' ? 'motion-safe:animate-blob-fast' : 'motion-safe:animate-blob',
          )}
        />
        <span
          aria-hidden
          className={cn(
            'absolute inset-0 flex items-center justify-center gap-[17%] pb-[6%]',
            state === 'thinking' && 'motion-safe:animate-look',
          )}
        >
          {[0, 1].map((eye) => (
            <span
              key={eye}
              className={cn(
                'h-[22%] w-[13%] rounded-full transition-transform duration-300 ease-spring',
                tone === 'light' ? 'bg-slate' : 'bg-paper',
                state === 'typing' ? 'scale-y-[0.35]' : 'motion-safe:animate-blink',
              )}
            />
          ))}
        </span>
      </span>
    </span>
  );
}
