"use client";

import { WEEKDAY_LONG, type HourRange, type WeekHours } from "@app/core";
import { Button, IconButton, Input, Row, Stack } from "@/components/ui";

const END_OF_DAY = "24:00";

/** The periods of one day: rows of "from" and "to". An empty list is a day off. Midnight as an end is written 00:00. */
export function RangesEditor({ name, value, onChange }: { name: string; value: HourRange[]; onChange: (next: HourRange[]) => void }) {
  const change = (index: number, patch: Partial<HourRange>) => onChange(value.map((range, i) => (i === index ? { ...range, ...patch } : range)));
  return (
    <Stack gap={2}>
      {value.length === 0 && <span className="ui-muted" style={{ lineHeight: "36px" }}>Off</span>}
      {value.map((range, index) => (
        <Row key={index}>
          <Input type="time" aria-label={`${name}, period ${index + 1} from`} value={range.start} onChange={(event) => change(index, { start: event.target.value })} style={{ width: 134 }} />
          <span aria-hidden="true">–</span>
          <Input type="time" aria-label={`${name}, period ${index + 1} to`} value={range.end === END_OF_DAY ? "00:00" : range.end} onChange={(event) => change(index, { end: event.target.value === "00:00" ? END_OF_DAY : event.target.value })} style={{ width: 134 }} />
          <IconButton icon="close" size="sm" label={`Remove period ${index + 1} of ${name}`} onClick={() => onChange(value.filter((_, i) => i !== index))} />
        </Row>
      ))}
      <div>
        <Button size="sm" variant="ghost" icon="plus" aria-label={`Add hours on ${name}`} disabled={value.length >= 6}
          onClick={() => onChange([...value, value.length === 0 ? { start: "09:00", end: "17:00" } : { start: value.at(-1)!.end === END_OF_DAY ? "" : value.at(-1)!.end, end: "" }])}>Add hours</Button>
      </div>
    </Stack>
  );
}

export function WeekHoursEditor({ value, onChange, weekStart = 1 }: { value: WeekHours; onChange: (next: WeekHours) => void; weekStart?: number }) {
  const order = Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
  return (
    <Stack gap={0}>
      {order.map((day) => (
        <div key={day} style={{ display: "grid", gridTemplateColumns: "minmax(84px, 120px) minmax(0, 1fr)", gap: "var(--s-3)", padding: "var(--s-3) 0", borderTop: day === order[0] ? 0 : "1px solid var(--line)" }}>
          <strong style={{ lineHeight: "36px", fontWeight: 500 }}>{WEEKDAY_LONG[day]}</strong>
          <RangesEditor name={WEEKDAY_LONG[day]!} value={value[String(day)] ?? []} onChange={(ranges) => onChange({ ...value, [day]: ranges })} />
        </div>
      ))}
    </Stack>
  );
}
