"use client";

import { useState, type KeyboardEvent } from "react";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const pad = (hour: number) => String(hour % 24).padStart(2, "0");
const format = (value: number) => new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value);

/** Emails per hour of the week, on average for such a day. Point, tap or use the arrow keys to read a value. */
export function Heatmap({ values, label, unit }: { /** [weekday, Monday first][hour] */ values: number[][]; label: string; unit: string }) {
  const [at, setAt] = useState<[number, number] | null>(null);
  const max = Math.max(...values.flat(), 0);
  const read = (day: number, hour: number) => `${FULL[day]}, ${pad(hour)}:00 to ${pad(hour + 1)}:00: ${format(values[day]![hour]!)} ${unit}`;
  const onKey = (event: KeyboardEvent) => {
    const step = ({ ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] } as Record<string, [number, number]>)[event.key];
    if (!step) return;
    event.preventDefault();
    setAt((now) => (now ? [Math.max(0, Math.min(6, now[0] + step[0])), Math.max(0, Math.min(23, now[1] + step[1]))] : [0, 9]));
  };
  return (
    <figure style={{ margin: 0 }}>
      <div className="rep-heat-frame" role="img" aria-label={`${label}. Use the arrow keys to read each hour.`} tabIndex={0} onKeyDown={onKey} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}>
        <table className="rep-heat" aria-hidden="true">
          <colgroup><col /></colgroup>
          <thead><tr><th />{Array.from({ length: 24 }, (_, hour) => <th key={hour}>{hour % 6 === 0 ? pad(hour) : ""}</th>)}</tr></thead>
          <tbody>
            {values.map((row, day) => (
              <tr key={day}>
                <th>{DAYS[day]}</th>
                {row.map((value, hour) => (
                  <td key={hour} data-on={at?.[0] === day && at[1] === hour ? "" : undefined} style={{ "--heat": `${max > 0 ? Math.round((value / max) * 100) : 0}%` } as React.CSSProperties} onPointerEnter={() => setAt([day, hour])} onPointerDown={() => setAt([day, hour])} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {max === 0 ? <div className="rep-heat-scale">None in this period</div> : <div className="rep-heat-scale"><span>0</span><span className="rep-heat-ramp" aria-hidden="true" /><span>{format(max)}</span></div>}
      <div className="rep-readout" aria-live="polite">{at ? read(at[0], at[1]) : ""}</div>
    </figure>
  );
}
