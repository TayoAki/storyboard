"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";

/*
 * Small SVG charts with no dependencies. Colours come from --series-1..4 in
 * globals.css (checked for colour-blind separation and contrast in both
 * themes, in that order: do not reorder or add a fifth). Text always uses the
 * normal text colours; only marks carry a series colour.
 */

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const plain = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const defaultFormat = (value: number) => (Math.abs(value) >= 10_000 ? compact.format(value) : plain.format(value));

/** Round axis ticks from 0 (or the lowest negative value) up past the largest value. `whole`: the values are counts, so never a fraction. */
export function ticks(min: number, max: number, whole = false, count = 4): number[] {
  const span = max - min || 1;
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((multiple) => multiple * power).find((candidate) => candidate >= rough && (!whole || Number.isInteger(candidate))) ?? (whole ? Math.ceil(rough) : rough);
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let value = start; value < max + step - 1e-9; value += step) out.push(Number(value.toFixed(10)));
  return out;
}

/** The chart's drawing width follows its container, so text never scales. */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(160, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

type Frame = {
  /** Describes the chart for screen readers and as its visible title when `title` is not set. */
  label: string;
  /** Visible title above the chart. */
  title?: ReactNode;
  /** Pixel height of the plot. Default 200. */
  height?: number;
  /** Formats values on the axis and in tooltips. */
  format?: (value: number) => string;
  className?: string;
};

const PAD = { top: 12, right: 12, bottom: 24, left: 44 };

function Tip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const style = x > width / 2 ? { right: width - x + 10 } : { left: x + 10 };
  return (
    <div className="ui-chart-tip" style={style} aria-hidden="true">
      {children}
    </div>
  );
}

function Axis({ values, y, width, format }: { values: number[]; y: (value: number) => number; width: number; format: (value: number) => string }) {
  return (
    <g aria-hidden="true">
      {values.map((value) => (
        <g key={value}>
          <line className={value === 0 ? "ui-chart-base" : "ui-chart-grid"} x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} />
          <text className="ui-chart-text" x={PAD.left - 8} y={y(value)} textAnchor="end" dominantBaseline="middle">
            {format(value)}
          </text>
        </g>
      ))}
    </g>
  );
}

/** Which x labels to draw so they do not collide: every nth, always including the first. */
function labelStep(count: number, plotWidth: number, longest: number): number {
  const room = Math.max(1, Math.floor(plotWidth / (longest * 6.5 + 14)));
  return Math.max(1, Math.ceil(count / room));
}

export type BarChartProps = Frame & { data: { label: string; value: number }[] };

/** Columns for comparing amounts across a few categories or days. One series only. Hover or use the arrow keys to read values. */
export function BarChart({ data, label, title, height = 200, format = defaultFormat, className }: BarChartProps) {
  const [ref, width] = useWidth(560);
  const [hover, setHover] = useState<number | null>(null);
  const values = data.map((item) => item.value);
  const axis = ticks(Math.min(0, ...values), Math.max(0, ...values), values.every(Number.isInteger));
  const low = axis[0] ?? 0;
  const high = axis[axis.length - 1] ?? 1;
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const y = (value: number) => PAD.top + plotH - ((value - low) / (high - low || 1)) * plotH;
  const band = plotW / Math.max(1, data.length);
  const bar = Math.max(2, Math.min(24, band - 2));
  const step = labelStep(data.length, plotW, Math.max(0, ...data.map((item) => item.label.length)));
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    setHover((current) => Math.max(0, Math.min(data.length - 1, (current ?? -1) + (event.key === "ArrowRight" ? 1 : -1))));
  };
  const active = hover !== null ? data[hover] : undefined;
  return (
    <figure className={cx("ui-chart", className)}>
      {title && <figcaption className="ui-chart-title">{title}</figcaption>}
      <div ref={ref} className="ui-chart-plot" onPointerLeave={() => setHover(null)}>
        <svg width={width} height={height} role="img" aria-label={`${label}. Use the left and right arrow keys to read each value.`} tabIndex={0} onKeyDown={onKey} onBlur={() => setHover(null)}>
          <Axis values={axis} y={y} width={width} format={format} />
          {data.map((item, index) => {
            const x = PAD.left + band * index + (band - bar) / 2;
            const top = Math.min(y(item.value), y(0));
            const size = Math.abs(y(item.value) - y(0));
            const r = Math.min(4, bar / 2, size);
            // Rounded at the data end, square at the baseline.
            const path = item.value >= 0
              ? `M${x},${top + size}V${top + r}Q${x},${top} ${x + r},${top}H${x + bar - r}Q${x + bar},${top} ${x + bar},${top + r}V${top + size}Z`
              : `M${x},${top}V${top + size - r}Q${x},${top + size} ${x + r},${top + size}H${x + bar - r}Q${x + bar},${top + size} ${x + bar},${top + size - r}V${top}Z`;
            return (
              <g key={index} onPointerEnter={() => setHover(index)}>
                <rect x={PAD.left + band * index} y={PAD.top} width={band} height={plotH} fill="transparent" />
                <path d={path} className={cx("ui-chart-bar", hover !== null && hover !== index && "ui-chart-dim")} />
                {index % step === 0 && (
                  <text className="ui-chart-text" x={x + bar / 2} y={height - 6} textAnchor="middle">
                    {item.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {active && hover !== null && (
          <Tip x={PAD.left + band * hover + band / 2} width={width}>
            <div className="ui-muted">{active.label}</div>
            <strong>{format(active.value)}</strong>
          </Tip>
        )}
        <div className="ui-sr-only" aria-live="polite">{active ? `${active.label}: ${format(active.value)}` : ""}</div>
      </div>
      <DataTable label={label} head={["", "Value"]} rows={data.map((item) => [item.label, format(item.value)])} />
    </figure>
  );
}

export type LineChartProps = Frame & {
  /** The x positions, in order: dates or other steps. */
  labels: string[];
  /** One to four lines. Each needs a value (or null for a gap) per label. */
  series: { name: string; values: (number | null)[] }[];
};

/** Lines for change over time. Up to four series; a legend appears for two or more. Hover or use the arrow keys to read values. */
export function LineChart({ labels, series, label, title, height = 200, format = defaultFormat, className }: LineChartProps) {
  const [ref, width] = useWidth(560);
  const [hover, setHover] = useState<number | null>(null);
  const shown = series.slice(0, 4);
  const all = shown.flatMap((line) => line.values.filter((value): value is number => value !== null));
  const axis = ticks(Math.min(0, ...all), Math.max(0, ...all), all.every(Number.isInteger));
  const low = axis[0] ?? 0;
  const high = axis[axis.length - 1] ?? 1;
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const x = (index: number) => PAD.left + (labels.length > 1 ? (index / (labels.length - 1)) * plotW : plotW / 2);
  const y = (value: number) => PAD.top + plotH - ((value - low) / (high - low || 1)) * plotH;
  const step = labelStep(labels.length, plotW, Math.max(0, ...labels.map((text) => text.length)));
  const nearest = (clientX: number, left: number) => Math.max(0, Math.min(labels.length - 1, Math.round(((clientX - left - PAD.left) / (plotW || 1)) * (labels.length - 1))));
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    setHover((current) => Math.max(0, Math.min(labels.length - 1, (current ?? -1) + (event.key === "ArrowRight" ? 1 : -1))));
  };
  return (
    <figure className={cx("ui-chart", className)}>
      {title && <figcaption className="ui-chart-title">{title}</figcaption>}
      {shown.length > 1 && (
        <ul className="ui-chart-legend">
          {shown.map((line, index) => (
            <li key={line.name}>
              <span className={`ui-chart-key ui-series-${index + 1}`} aria-hidden="true" />
              {line.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="ui-chart-plot" onPointerLeave={() => setHover(null)} onPointerMove={(event) => setHover(nearest(event.clientX, event.currentTarget.getBoundingClientRect().left))}>
        <svg width={width} height={height} role="img" aria-label={`${label}. Use the left and right arrow keys to read each point.`} tabIndex={0} onKeyDown={onKey} onBlur={() => setHover(null)}>
          <Axis values={axis} y={y} width={width} format={format} />
          {labels.map((text, index) =>
            index % step === 0 ? (
              <text key={index} className="ui-chart-text" x={x(index)} y={height - 6} textAnchor={index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle"} aria-hidden="true">
                {text}
              </text>
            ) : null,
          )}
          {hover !== null && <line className="ui-chart-cross" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} />}
          {shown.map((line, index) => {
            let d = "";
            let pen = false;
            line.values.forEach((value, at) => {
              if (value === null) pen = false;
              else {
                d += `${pen ? "L" : "M"}${x(at).toFixed(1)},${y(value).toFixed(1)}`;
                pen = true;
              }
            });
            const point = hover !== null ? line.values[hover] : null;
            return (
              <g key={line.name} className={`ui-series-${index + 1}`}>
                <path d={d} className="ui-chart-line" />
                {hover !== null && point != null && <circle className="ui-chart-dot" cx={x(hover)} cy={y(point)} r={4} />}
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <Tip x={x(hover)} width={width}>
            <div className="ui-muted">{labels[hover]}</div>
            {shown.map((line, index) => (
              <div key={line.name} className="ui-chart-tip-row">
                <span className={`ui-chart-key ui-series-${index + 1}`} />
                {shown.length > 1 && <span>{line.name}</span>}
                <strong>{line.values[hover] == null ? "–" : format(line.values[hover] as number)}</strong>
              </div>
            ))}
          </Tip>
        )}
        <div className="ui-sr-only" aria-live="polite">
          {hover !== null ? `${labels[hover]}: ${shown.map((line) => `${line.name} ${line.values[hover] == null ? "no value" : format(line.values[hover] as number)}`).join(", ")}` : ""}
        </div>
      </div>
      <DataTable label={label} head={["", ...shown.map((line) => line.name)]} rows={labels.map((text, at) => [text, ...shown.map((line) => (line.values[at] == null ? "" : format(line.values[at] as number)))])} />
    </figure>
  );
}

/**
 * The same numbers as a table, for screen readers. A table does not obey
 * width: 1px, so it sits inside a clipped box; on its own it grew as wide as
 * its columns and made pages scroll sideways on phones.
 */
function DataTable({ label, head, rows }: { label: string; head: string[]; rows: string[][] }) {
  return (
    <div className="ui-sr-only">
    <table>
      <caption>{label}</caption>
      <thead>
        <tr>{head.map((text, index) => <th key={index} scope="col">{text}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>{row.map((text, at) => (at === 0 ? <th key={at} scope="row">{text}</th> : <td key={at}>{text}</td>))}</tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export type SparklineProps = {
  values: number[];
  /** Says what the line shows, for screen readers: "Emails handled, last 14 days". */
  label: string;
  width?: number;
  height?: number;
  className?: string;
};

/** A tiny trend line with no axes, for a StatCard or a table cell. The last point is marked. */
export function Sparkline({ values, label, width = 96, height = 32, className }: SparklineProps) {
  const id = useId();
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = 5;
  const x = (index: number) => pad + (values.length > 1 ? (index / (values.length - 1)) * (width - pad * 2) : (width - pad * 2) / 2);
  const y = (value: number) => pad + (height - pad * 2) * (1 - (value - min) / (max - min || 1));
  const d = values.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join("");
  const last = values.length - 1;
  return (
    <svg className={cx("ui-sparkline ui-series-1", className)} width={width} height={height} role="img" aria-labelledby={id}>
      <title id={id}>{`${label}: from ${plain.format(values[0]!)} to ${plain.format(values[last]!)}`}</title>
      <path d={d} className="ui-chart-line" />
      <circle className="ui-chart-dot" cx={x(last)} cy={y(values[last]!)} r={3.5} />
    </svg>
  );
}
