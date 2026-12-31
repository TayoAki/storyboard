"use client";

import { describeRepeat, formatRepeat, parseRepeat, WEEKDAY_LONG, weekdayOf, type RepeatRule } from "@app/core";
import { useState } from "react";
import { Checkbox, Field, Grid, Input, NumberInput, Row, Select, Stack } from "@/components/ui";

type Every = "none" | "DAILY" | "workdays" | "WEEKLY" | "MONTHLY" | "YEARLY" | "custom";
const WORKDAYS = "1,2,3,4,5";
function everyOf(rule: RepeatRule | null): Every {
  if (!rule) return "none";
  const plain = !rule.byMonth && !rule.byMonthDay && !rule.bySetPos && !rule.byDay?.some((entry) => entry.n);
  if (!plain || rule.count) return "custom";
  if (rule.freq === "WEEKLY") return rule.interval === 1 && rule.byDay?.map((entry) => entry.day).sort().join() === WORKDAYS ? "workdays" : "WEEKLY";
  return rule.byDay ? "custom" : rule.freq;
}

/** How a task repeats, counted from its due date. The rules are the calendar's own. */
export function RepeatField({ value, day, onChange }: { value: string | null; day: string | null; onChange: (value: string | null) => void }) {
  const [start] = useState(() => { const parsed = value ? parseRepeat(value) : null; return parsed?.ok ? parsed.rule : null; });
  const [every, setEvery] = useState<Every>(() => everyOf(start));
  const [interval, setInterval] = useState(start?.interval ?? 1);
  const [days, setDays] = useState<number[]>(() => start?.byDay?.map((entry) => entry.day) ?? []);
  const [until, setUntil] = useState(start?.until?.slice(0, 10) ?? "");

  const build = (next: { every: Every; interval: number; days: number[]; until: string }): RepeatRule | null => {
    if (next.every === "none" || !day) return null;
    if (next.every === "custom") return start;
    const chosen = next.every === "workdays" ? [1, 2, 3, 4, 5] : next.days.length ? next.days : [weekdayOf(day)];
    return {
      freq: next.every === "workdays" ? "WEEKLY" : next.every, interval: next.every === "workdays" ? 1 : Math.min(99, Math.max(1, Math.floor(next.interval) || 1)), weekStart: 1,
      ...(next.every === "WEEKLY" || next.every === "workdays" ? { byDay: chosen.map((one) => ({ day: one })) } : {}), ...(next.until ? { until: next.until } : {}),
    };
  };
  const now = { every, interval, days, until };
  const change = (patch: Partial<typeof now>) => {
    const next = { ...now, ...patch };
    setEvery(next.every); setInterval(next.interval); setDays(next.days); setUntil(next.until);
    const rule = build(next);
    onChange(rule ? formatRepeat(rule) : null);
  };
  const shown = value ? parseRepeat(value) : null;
  return (
    <Stack gap={3}>
      <Grid min={180} style={{ alignItems: "start" }}>
        <Field label="Repeats" hint={day ? undefined : "Give the task a due date first."}>
          <Select value={day ? every : "none"} disabled={!day} onChange={(event) => change({ every: event.target.value as Every })} options={[
            { value: "none", label: "Does not repeat" }, { value: "DAILY", label: "Every day" }, { value: "workdays", label: "Every working day" }, { value: "WEEKLY", label: "Every week" }, { value: "MONTHLY", label: "Every month" }, { value: "YEARLY", label: "Every year" },
            ...(everyOf(start) === "custom" ? [{ value: "custom", label: "As it is now" }] : []),
          ]} />
        </Field>
        {day && ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(every) && <Field label={`Every how many ${{ DAILY: "days", WEEKLY: "weeks", MONTHLY: "months", YEARLY: "years" }[every as string]}`}><NumberInput min={1} max={99} value={interval} onChange={(event) => change({ interval: Number(event.target.value) })} /></Field>}
        {day && every !== "none" && every !== "custom" && <Field label="Last date" optional><Input type="date" min={day} value={until} onChange={(event) => change({ until: event.target.value })} /></Field>}
      </Grid>
      {day && every === "WEEKLY" && (
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="ui-sr-only">On these days</legend>
          <Row gap={4}>{[1, 2, 3, 4, 5, 6, 0].map((one) => <Checkbox key={one} label={WEEKDAY_LONG[one]!.slice(0, 3)} checked={(days.length ? days : [weekdayOf(day)]).includes(one)} onChange={(event) => { const from = days.length ? days : [weekdayOf(day)]; change({ days: event.target.checked ? [...from, one].sort() : from.filter((other) => other !== one) }); }} />)}</Row>
        </fieldset>
      )}
      {day && shown?.ok && <span className="ui-muted" aria-live="polite">{describeRepeat(shown.rule)}. Finishing one makes the next.</span>}
    </Stack>
  );
}
