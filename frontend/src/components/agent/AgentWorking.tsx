import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { WorkingDots } from './WorkingStatus';

const STILL_WORKING_MS = 20_000;

/**
 * Shown from the moment a message is sent until the AI's first words arrive, so a turn never looks idle.
 * BUILDER-ENHANCEMENTS J9: never a guess. The run's own phase when it has said one ("Planning your app"), else
 * "Thinking…", and after a while with nothing new, "Still working…".
 */
export function AgentWorking({ label, className }: { label?: string | null; className?: string }) {
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), STILL_WORKING_MS);
    return () => clearTimeout(timer);
  }, []);

  const text = label ?? (waited ? 'Still working…' : 'Thinking…');
  return (
    <output
      aria-label="The AI is working"
      className={cn('flex animate-in items-center gap-3 px-1 py-1 duration-500 fade-in', className)}
    >
      <WorkingDots />
      <span
        key={text}
        className="animate-in text-sm font-medium text-muted-foreground duration-500 ease-spring fade-in slide-in-from-bottom-1"
      >
        {text}
      </span>
    </output>
  );
}
