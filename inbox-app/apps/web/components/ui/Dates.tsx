"use client";

import { useEffect, useId, useState } from "react";
import { Button } from "./Button";
import { cx } from "./cx";
import { dateTimeProblem, formatRange, joinDateTime, matchPreset, RANGE_PRESETS, rangeProblem, splitDateTime, toDay, type DateRange, type RangePreset } from "./date-range";
import { useFieldProps } from "./Field";
import { Popover } from "./Floating";

export type DateRangePickerProps = {
  /** The chosen days ("YYYY-MM-DD", both included), or null for no range. */
  value: DateRange | null;
  onChange: (range: DateRange | null) => void;
  /** Shortcuts shown above the two date boxes. Default: today, last 7 / 30 / 90 days, this month. */
  presets?: RangePreset[];
  /** Earliest and latest day that may be chosen. */
  min?: string;
  max?: string;
  /** Longest range allowed, in days. */
  maxDays?: number;
  /** Shown on the button when nothing is chosen. Also adds a "Clear" button. */
  placeholder?: string;
  /** Names the control: "Period". */
  label?: string;
  disabled?: boolean;
  className?: string;
};

/**
 * A button that shows a period and opens a small panel to change it: one-press
 * shortcuts, or a start and an end date. Uses the device's own date boxes, so
 * it works with a keyboard, a screen reader and a phone's date wheel.
 */
export function DateRangePicker({ value, onChange, presets = RANGE_PRESETS, min, max, maxDays, placeholder, label = "Period", disabled, className }: DateRangePickerProps) {
  // "Today" is only known in the browser; until then no shortcut is ticked.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(toDay(new Date())), []);
  const preset = today ? matchPreset(value, today, presets) : null;
  const text = value ? (presets.find((entry) => entry.id === preset)?.label ?? formatRange(value)) : (placeholder ?? "Any time");
  return (
    <Popover
      label={label}
      trigger={
        <Button icon="calendar" iconEnd="chevron-down" disabled={disabled} className={cx("ui-daterange", className)} aria-label={`${label}: ${value ? formatRange(value) : text}`}>
          {text}
        </Button>
      }
    >
      {(close) => (
        <RangePanel
          value={value}
          today={today ?? toDay(new Date())}
          presets={presets}
          active={preset}
          limits={{ min, max, maxDays }}
          clearable={placeholder !== undefined}
          onPick={(range) => {
            onChange(range);
            close();
          }}
        />
      )}
    </Popover>
  );
}

function RangePanel({ value, today, presets, active, limits, clearable, onPick }: { value: DateRange | null; today: string; presets: RangePreset[]; active: string | null; limits: { min?: string; max?: string; maxDays?: number }; clearable: boolean; onPick: (range: DateRange | null) => void }) {
  const [from, setFrom] = useState(value?.from ?? "");
  const [to, setTo] = useState(value?.to ?? "");
  const [tried, setTried] = useState(false);
  const id = useId();
  const problem = rangeProblem(from, to, limits);
  return (
    <form
      className="ui-daterange-panel"
      // The message under the boxes explains a bad range; the browser's own bubble would hide it.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!problem) onPick({ from, to });
      }}
    >
      <div className="ui-daterange-presets" role="group" aria-label="Shortcuts">
        {presets.map((preset) => (
          <Button key={preset.id} size="sm" variant={preset.id === active ? "primary" : "secondary"} aria-pressed={preset.id === active} onClick={() => onPick(preset.range(today))}>
            {preset.label}
          </Button>
        ))}
      </div>
      <div className="ui-daterange-fields">
        <label className="ui-field" htmlFor={`${id}-from`}>
          <span className="ui-label">From</span>
          <input id={`${id}-from`} type="date" className="ui-input" value={from} min={limits.min} max={to || limits.max} onChange={(event) => setFrom(event.target.value)} aria-invalid={tried && !!problem} aria-describedby={tried && problem ? `${id}-problem` : undefined} />
        </label>
        <label className="ui-field" htmlFor={`${id}-to`}>
          <span className="ui-label">To</span>
          <input id={`${id}-to`} type="date" className="ui-input" value={to} min={from || limits.min} max={limits.max} onChange={(event) => setTo(event.target.value)} aria-invalid={tried && !!problem} aria-describedby={tried && problem ? `${id}-problem` : undefined} />
        </label>
      </div>
      {tried && problem && (
        <p id={`${id}-problem`} className="ui-error" role="alert">
          {problem}
        </p>
      )}
      <div className="ui-form-actions">
        <Button type="submit" variant="primary" size="sm">
          Apply
        </Button>
        {clearable && value && (
          <Button size="sm" variant="ghost" onClick={() => onPick(null)}>
            Clear
          </Button>
        )}
      </div>
    </form>
  );
}

export type DateTimePickerProps = {
  /** A local date and time, "YYYY-MM-DDTHH:mm", or "" for none. Turn it into an instant with `new Date(value)`. */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Earliest and latest allowed, in the same form. */
  min?: string;
  max?: string;
  /** Minutes between the times offered. Default 5. */
  stepMinutes?: number;
  name?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
};

/**
 * A date box and a time box that together give one local date-time (snooze
 * until, send later). Reports "" until both parts are set. Put it in a Field
 * for the label; the Field's hint and error apply to both boxes.
 */
export function DateTimePicker({ value, defaultValue, onChange, min, max, stepMinutes = 5, name, disabled, className, ...rest }: DateTimePickerProps) {
  const [inner, setInner] = useState(() => splitDateTime(defaultValue));
  const controlled = value !== undefined;
  // A half-filled pair has no value to report, so the parts are kept here until both are set.
  const [parts, setParts] = useState(() => splitDateTime(value));
  useEffect(() => {
    if (controlled && value !== joinDateTime(parts.day, parts.time)) setParts(splitDateTime(value));
    // Deliberately only when the value changes from outside, not on every keystroke in a part.
  }, [value]);
  const shown = controlled ? parts : inner;
  const field = useFieldProps(rest);
  const set = (next: { day: string; time: string }) => {
    if (controlled) setParts(next);
    else setInner(next);
    const before = joinDateTime(shown.day, shown.time);
    const after = joinDateTime(next.day, next.time);
    if (after !== before) onChange?.(after);
  };
  const joined = joinDateTime(shown.day, shown.time);
  const problem = dateTimeProblem(joined, { min, max });
  const describedBy = [field["aria-describedby"], problem ? `${field.id}-range` : null].filter(Boolean).join(" ") || undefined;
  const shared = { disabled, "aria-describedby": describedBy, "aria-invalid": field["aria-invalid"] || !!problem || undefined, required: field.required };
  return (
    <div className={cx("ui-datetime", className)} role="group">
      {name && <input type="hidden" name={name} value={joined} />}
      <input type="date" className="ui-input" id={field.id} aria-label="Date" value={shown.day} min={min?.slice(0, 10)} max={max?.slice(0, 10)} onChange={(event) => set({ day: event.target.value, time: shown.time || (event.target.value ? "09:00" : "") })} {...shared} />
      <input type="time" className="ui-input" aria-label="Time" value={shown.time} step={stepMinutes * 60} onChange={(event) => set({ day: shown.day, time: event.target.value })} {...shared} />
      {problem && (
        <p id={`${field.id}-range`} className="ui-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
