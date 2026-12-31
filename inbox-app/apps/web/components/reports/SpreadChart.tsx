"use client";

import { formatDuration } from "@app/core";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export type SpreadPoint = { label: string; n: number; median: number | null; low: number | null; high: number | null };
const PAD = { top: 12, right: 12, bottom: 24, left: 64 };
const STEPS = [300, 600, 900, 1800, 3600, 7200, 10_800, 14_400, 21_600, 43_200, 86_400, 172_800, 259_200, 432_000, 604_800, 1_209_600, 2_592_000];

/** The middle answer of each week as a dot, the middle half of the answers as a bar. Weeks with too few answers stay empty. */
export function SpreadChart({ points, label, working, height = 220 }: { points: SpreadPoint[]; label: string; working: boolean; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(160, Math.round(entry.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const top = Math.max(60, ...points.map((point) => point.high ?? 0));
  const step = STEPS.find((candidate) => candidate * 4 >= top) ?? Math.ceil(top / 4 / 86_400) * 86_400;
  const max = Math.ceil(top / step) * step;
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, points.length);
  const x = (index: number) => PAD.left + band * (index + 0.5);
  const y = (value: number) => PAD.top + plotH * (1 - value / max);
  const every = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(plotW / 56))));
  const read = (point: SpreadPoint) => (point.median === null ? `not enough yet (${point.n} answers)` : `${formatDuration(point.median, working)}, middle half ${formatDuration(point.low!, working)} to ${formatDuration(point.high!, working)}, ${point.n} answers`);
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setAt((now) => Math.max(0, Math.min(points.length - 1, (now ?? -1) + (event.key === "ArrowRight" ? 1 : -1))));
  };
  const active = at === null ? null : points[at]!;
  return (
    <figure className="ui-chart">
      <ul className="ui-chart-legend"><li><span className="rep-key-dot" aria-hidden="true" />Median</li><li><span className="rep-key-range" aria-hidden="true" />Middle half of the answers</li></ul>
      <div ref={box} className="ui-chart-plot" onPointerLeave={() => setAt(null)}>
        <svg width={width} height={height} role="img" aria-label={`${label}. Use the left and right arrow keys to read each week.`} tabIndex={0} onKeyDown={onKey} onBlur={() => setAt(null)}>
          {Array.from({ length: Math.round(max / step) + 1 }, (_, index) => index * step).map((value) => (
            <g key={value} aria-hidden="true">
              <line className={value ? "ui-chart-grid" : "ui-chart-base"} x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} />
              <text className="ui-chart-text" x={PAD.left - 8} y={y(value)} textAnchor="end" dominantBaseline="middle">{value ? formatDuration(value, working) : "0"}</text>
            </g>
          ))}
          {points.map((point, index) => (
            <g key={index} onPointerEnter={() => setAt(index)}>
              <rect x={PAD.left + band * index} y={PAD.top} width={band} height={plotH} fill="transparent" />
              {point.median !== null && <><line className="rep-range" x1={x(index)} x2={x(index)} y1={y(point.low!)} y2={y(point.high!)} /><circle className="rep-range-dot" cx={x(index)} cy={y(point.median)} r={at === index ? 6 : 5} /></>}
              {index % every === 0 && <text className="ui-chart-text" x={x(index)} y={height - 6} textAnchor="middle" aria-hidden="true">{point.label}</text>}
            </g>
          ))}
        </svg>
        {active && <div className="ui-chart-tip" aria-hidden="true" style={{ ...(x(at!) > width / 2 ? { right: width - x(at!) + 10 } : { left: x(at!) + 10 }), whiteSpace: "normal", maxWidth: width / 2 - 20 }}><div className="ui-muted">Week of {active.label}</div>{read(active)}</div>}
        <div className="ui-sr-only" aria-live="polite">{active ? `Week of ${active.label}: ${read(active)}` : ""}</div>
      </div>
    </figure>
  );
}
