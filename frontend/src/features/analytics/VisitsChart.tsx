import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';

export interface ChartPoint {
  /** `YYYY-MM-DD`, or `YYYY-MM` for months. */
  bucket: string;
  value: number;
}

const HEIGHT = 180;
const PAD = { top: 12, right: 12, bottom: 24, left: 36 };

export function formatBucket(bucket: string, long = false): string {
  const monthly = bucket.length === 7;
  const date = new Date(`${monthly ? `${bucket}-01` : bucket}T00:00:00`);
  return date.toLocaleDateString(
    'en',
    monthly
      ? { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined }
      : { month: 'short', day: 'numeric', weekday: long ? 'short' : undefined },
  );
}

/** A round top for the axis: 1, 2 or 5 times a power of ten, at least the largest value. */
function niceMax(value: number): number {
  if (value <= 4) {
    return 4;
  }
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((step) => step * power).find((top) => top >= value) ?? value;
}

/**
 * ANALYTICS-SEO-PLAN AS3.3: one line, a point per day (or month), with a crosshair and a readout. One series, so no
 * legend: the card's title names it. The arrow keys move the readout; a table carries the same numbers for screen
 * readers.
 */
export function VisitsChart({ points, label }: { points: ChartPoint[]; label: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(240, entry!.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const top = niceMax(Math.max(0, ...points.map((point) => point.value)));
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const step = points.length > 1 ? plotWidth / (points.length - 1) : 0;
  const x = (index: number) => PAD.left + (points.length > 1 ? index * step : plotWidth / 2);
  const y = (value: number) => PAD.top + plotHeight - (value / top) * plotHeight;
  const line = points
    .map((point, index) => `${index ? 'L' : 'M'}${x(index)},${y(point.value)}`)
    .join('');
  const area = points.length > 1 ? `${line}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z` : '';
  const ticks = [0, top / 2, top];
  const labelled = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter(
    (index, position, all) => index >= 0 && all.indexOf(index) === position,
  );

  const pick = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const offset = event.clientX - box.left;
    setActive(
      points.length > 1 ? Math.min(points.length - 1, Math.max(0, Math.round(offset / step))) : 0,
    );
  };
  const point = active === null ? null : points[active];
  const focused = points[active ?? points.length - 1];
  return (
    <div
      ref={frame}
      className="relative w-full rounded-md has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring"
    >
      {/* The keyboard's way through the chart: the arrow keys move the readout day by day. */}
      <input
        type="range"
        className="sr-only"
        min={0}
        max={Math.max(0, points.length - 1)}
        value={active ?? points.length - 1}
        aria-label={`${label} per ${points[0]?.bucket.length === 7 ? 'month' : 'day'}`}
        aria-valuetext={
          focused
            ? `${formatBucket(focused.bucket, true)}: ${focused.value} ${label.toLowerCase()}`
            : undefined
        }
        onChange={(event) => setActive(Number(event.target.value))}
        onFocus={() => setActive((current) => current ?? points.length - 1)}
        onBlur={() => setActive(null)}
      />
      <svg width={width} height={HEIGHT} aria-hidden className="block overflow-visible">
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-separator"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 8}
              y={y(tick)}
              dy="0.32em"
              textAnchor="end"
              className="fill-muted-foreground text-[11px] tabular-nums"
            >
              {Number.isInteger(tick) ? tick.toLocaleString('en') : ''}
            </text>
          </g>
        ))}
        {labelled.map((index) => (
          <text
            key={index}
            x={x(index)}
            y={HEIGHT - 6}
            textAnchor={
              index === 0 && points.length > 1
                ? 'start'
                : index === points.length - 1 && points.length > 1
                  ? 'end'
                  : 'middle'
            }
            className="fill-muted-foreground text-[11px]"
          >
            {formatBucket(points[index]!.bucket)}
          </text>
        ))}
        {area && <path d={area} className="fill-primary/[0.07]" />}
        <path
          d={line}
          fill="none"
          className="stroke-primary"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {points.length === 1 && (
          <circle
            cx={x(0)}
            cy={y(points[0]!.value)}
            r={4}
            className="fill-primary stroke-card"
            strokeWidth={2}
          />
        )}
        {point && active !== null && (
          <g>
            <line
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={PAD.top + plotHeight}
              className="stroke-foreground/25"
              strokeWidth={1}
            />
            <circle
              cx={x(active)}
              cy={y(point.value)}
              r={4.5}
              className="fill-primary stroke-card"
              strokeWidth={2}
            />
          </g>
        )}
        <rect
          x={PAD.left - step / 2}
          y={0}
          width={plotWidth + step}
          height={HEIGHT}
          fill="transparent"
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
        />
      </svg>
      {point && active !== null && (
        <div
          className={cn(
            'pointer-events-none absolute top-0 z-10 rounded-lg border bg-popover px-2.5 py-1.5 text-xs shadow-soft',
            x(active) > width / 2 ? '-translate-x-[calc(100%+10px)]' : 'translate-x-[10px]',
          )}
          style={{ left: x(active) }}
          aria-live="polite"
        >
          <p className="text-muted-foreground">{formatBucket(point.bucket, true)}</p>
          <p className="font-medium tabular-nums">
            {point.value.toLocaleString('en')} {label.toLowerCase()}
          </p>
        </div>
      )}
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {points.map((row) => (
            <tr key={row.bucket}>
              <th scope="row">{formatBucket(row.bucket, true)}</th>
              <td>{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
