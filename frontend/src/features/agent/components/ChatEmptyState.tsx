import { AgentAvatar } from '@/components/agent/AgentAvatar';

const STARTER_CHIPS = [
  'Make my headline punchier',
  'Add my Instagram link',
  'Try different colors',
  'Add a reviews section',
];

/** The AI's greeting plus starter chips when a project has no messages yet (F7.6.1). */
export function ChatEmptyState({ onSuggestion }: { onSuggestion: (text: string) => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
      <div className="animate-pop">
        <AgentAvatar size="xl" />
      </div>
      <div className="animate-[rise_0.7s_var(--ease-spring)_0.1s_both]">
        <p className="font-heading text-2xl font-bold tracking-tight">What should we change?</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Describe it in your own words, or try one of these:
        </p>
      </div>
      <div className="flex max-w-md stagger flex-wrap justify-center gap-2">
        {STARTER_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => onSuggestion(chip)}
            className="pressable rounded-full border border-pebble bg-card px-4 py-2 text-sm font-medium hover:-translate-y-0.5 hover:border-slate/40 hover:shadow-soft"
          >
            {chip}
          </button>
        ))}
      </div>
    </div>
  );
}
