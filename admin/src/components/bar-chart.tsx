/** A small daily bar chart (no library): one series, hover shows the value. */
export function BarChart({
  title,
  data,
  format,
  headline,
}: {
  title: string;
  data: { label: string; value: number }[];
  format: (value: number) => string;
  /** The number beside the title; the period's total by default (a rate passes its own). */
  headline?: number | null;
}) {
  const max = Math.max(...data.map((point) => point.value), 0);
  const total =
    headline === undefined ? data.reduce((sum, point) => sum + point.value, 0) : headline;
  const width = 300;
  const height = 80;
  const gap = 2;
  const barWidth = data.length > 0 ? (width - gap * (data.length - 1)) / data.length : 0;
  return (
    <figure className="rounded-card border-line/70 bg-panel border px-5 py-4 shadow-soft">
      <figcaption className="flex items-baseline justify-between gap-2 text-xs text-muted">
        <span>{title}</span>
        <span className="font-heading text-lg font-bold text-ink tabular-nums">
          {total === null ? '-' : format(total)}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-2 h-20 w-full"
        preserveAspectRatio="none"
        aria-hidden
      >
        {data.map((point, index) => {
          const barHeight =
            max > 0 ? Math.max((point.value / max) * height, point.value > 0 ? 2 : 0) : 0;
          return (
            <rect
              key={point.label}
              x={index * (barWidth + gap)}
              y={height - barHeight}
              width={barWidth}
              height={barHeight}
              rx={2}
              className="fill-slate/75 transition-colors hover:fill-slate"
            >
              <title>{`${point.label}: ${format(point.value)}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>{data[0]?.label ?? ''}</span>
        <span>{data.at(-1)?.label ?? ''}</span>
      </div>
    </figure>
  );
}
