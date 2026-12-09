/** What the AI is likely doing between two visible steps (CHAT-RELIABILITY-PLAN R4.2). It only decides whether the
 * live line shows: BUILDER-ENHANCEMENTS J9 replaced the guessed phrases ("Nearly done") with the run's own phases. */
export type WorkingPhase = 'start' | 'build' | 'afterEdit' | 'light';

/** Three dots in a wave; static under reduced motion. */
export function WorkingDots() {
  return (
    <span aria-hidden className="flex items-center gap-1">
      {[0, 140, 280].map((delay) => (
        <span
          key={delay}
          className="size-1.5 rounded-full bg-slate motion-safe:animate-wave-dot"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}
