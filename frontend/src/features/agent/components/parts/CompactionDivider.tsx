/** Where a long chat was summarized (A8.3.1 / §2.5). Everything above stays readable. */
export function CompactionDivider() {
  return (
    <div className="flex items-center gap-3 py-1 text-[11px] text-muted-foreground">
      <hr className="flex-1 border-border" />
      <span className="max-w-[80%] text-center">
        The earlier conversation was summarized to keep things quick. What you agreed still stands.
      </span>
      <hr className="flex-1 border-border" />
    </div>
  );
}
