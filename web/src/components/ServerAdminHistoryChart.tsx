import { type KeyboardEvent, useState } from 'react';

export interface HistoryChartPoint {
  at: Date;
  /** Null when the bucket has no measurement, for example an hour without requests. */
  value: number | null;
}

/** The value a full-height bar stands for; null when nothing can be drawn. */
export function historyChartPeak(points: HistoryChartPoint[]): number | null {
  const present = points
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  if (present.length === 0) return null;
  const peak = Math.max(...present);
  return peak > 0 ? peak : null;
}

const VIEW_HEIGHT = 100;
const BAR_INSET = 0.18;
/** A bucket without a measurement, or at zero, keeps a short neutral mark. */
const EMPTY_MARK_HEIGHT = 2;
/** The smallest bar of a value above zero, so a low value stays visible. */
const MIN_BAR_HEIGHT = 3;

/**
 * ServerAdmin history as bars that start at zero: the top line carries the
 * peak value, the bottom row the first and last bucket. Pointing at a bucket,
 * tapping it, or the arrow keys on the focused chart replace the bottom row
 * with that bucket's time and value. Each bucket has its own full-height
 * target, so nothing follows the pointer. No animation, so reduced motion
 * needs no case.
 */
export function ServerAdminHistoryChart({
  points,
  label,
  peakLabel,
  formatValue,
  formatTime,
  tone = 'brand',
}: {
  points: HistoryChartPoint[];
  /** Accessible name, such as "Response time in the chosen range". */
  label: string;
  /** Text of the top line, such as "Peak 250 ms". */
  peakLabel: (value: string) => string;
  formatValue: (value: number | null) => string;
  formatTime: (at: Date) => string;
  tone?: 'brand' | 'danger';
}) {
  const [active, setActive] = useState<number | null>(null);
  const peak = historyChartPeak(points);
  if (peak === null || points.length === 0) return null;

  const last = points.length - 1;
  const current = active === null ? null : points[Math.min(active, last)];
  const readout = (point: HistoryChartPoint) =>
    `${formatTime(point.at)} · ${formatValue(point.value)}`;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const from = active ?? last;
    const next =
      event.key === 'ArrowLeft'
        ? from - 1
        : event.key === 'ArrowRight'
          ? from + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  }

  return (
    <div className={`server-admin-chart is-${tone}`}>
      <span className="server-admin-chart-peak">
        {peakLabel(formatValue(peak))}
      </span>
      {/* A range input cannot hold the bars; the slider role gives the same keys and value text. */}
      <div
        className="server-admin-chart-plot"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={active ?? last}
        aria-valuetext={readout(current ?? points[last])}
        onKeyDown={onKeyDown}
        onFocus={() => setActive((value) => value ?? last)}
        onBlur={() => setActive(null)}
        onPointerLeave={(event) => {
          // A tap keeps its bar; a mouse that leaves releases it.
          if (event.pointerType === 'mouse') setActive(null);
        }}
      >
        <svg
          viewBox={`0 0 ${points.length} ${VIEW_HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          {points.map((point, index) => {
            const empty = point.value === null || point.value <= 0;
            const height = empty
              ? EMPTY_MARK_HEIGHT
              : Math.max(
                  MIN_BAR_HEIGHT,
                  ((point.value ?? 0) / peak) * VIEW_HEIGHT,
                );
            return (
              <g key={point.at.getTime()}>
                <rect
                  className={
                    index === active
                      ? 'is-active'
                      : empty
                        ? 'is-empty'
                        : undefined
                  }
                  x={index + BAR_INSET}
                  y={VIEW_HEIGHT - height}
                  width={1 - 2 * BAR_INSET}
                  height={height}
                />
                <rect
                  className="is-target"
                  x={index}
                  y={0}
                  width={1}
                  height={VIEW_HEIGHT}
                  onPointerEnter={() => setActive(index)}
                  onPointerDown={() => setActive(index)}
                />
              </g>
            );
          })}
        </svg>
      </div>
      <span className="server-admin-chart-axis">
        {current ? (
          <strong>{readout(current)}</strong>
        ) : (
          <>
            <span>{formatTime(points[0].at)}</span>
            <span>{formatTime(points[last].at)}</span>
          </>
        )}
      </span>
    </div>
  );
}
