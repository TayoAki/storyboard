"use client";

import { MAX_DELAY_MINUTES, splitDelay, UNIT_MINUTES, type DelayUnit } from "@app/core";
import { useState } from "react";
import { Button, Checkbox, Field, NumberInput, Row, Select, Stack } from "@/components/ui";
import type { Timing } from "./draft";

const CANCEL: { value: Timing["cancelIf"][number]; label: string }[] = [
  { value: "replied", label: "I replied to it" },
  { value: "starred", label: "I starred it" },
  { value: "read", label: "I read it" },
];
const UNITS: { value: DelayUnit; label: string }[] = [
  { value: "minutes", label: "minutes" },
  { value: "hours", label: "hours" },
  { value: "days", label: "days" },
];

/**
 * "Wait before doing this": folded to one small button until used. `what`
 * names the action for screen readers. The unit is kept here, so 24 hours
 * stays "24 hours" while it is being typed.
 */
export function DelayControl({ value, onChange, what }: { value?: Timing; onChange: (timing: Timing | undefined) => void; what: string }) {
  const [unit, setUnit] = useState<DelayUnit>(() => (value?.delayMinutes ? splitDelay(value.delayMinutes).unit : "days"));
  if (!value) {
    const start = () => {
      setUnit("days");
      onChange({ delayMinutes: UNIT_MINUTES.days, cancelIf: [] });
    };
    return (
      <Row>
        <Button size="sm" variant="ghost" icon="clock" aria-label={`Wait before doing this: ${what}`} onClick={start}>Wait before doing this</Button>
      </Row>
    );
  }
  const amount = value.delayMinutes / UNIT_MINUTES[unit];
  const setDelay = (next: number, nextUnit: DelayUnit) => onChange({ ...value, delayMinutes: Math.round(next * UNIT_MINUTES[nextUnit]) });
  return (
    <Stack gap={3} role="group" aria-label={`Wait before: ${what}`} style={{ borderLeft: "3px solid var(--line)", paddingLeft: "var(--s-3)" }}>
      <Row gap={2} align="end">
        <Field label="Wait">
          <NumberInput
            min={1}
            max={MAX_DELAY_MINUTES / UNIT_MINUTES[unit]}
            style={{ width: 80 }}
            value={Number.isFinite(amount) ? amount : ""}
            onChange={(event) => setDelay(event.target.value === "" ? Number.NaN : Number(event.target.value), unit)}
          />
        </Field>
        <Select
          aria-label="Minutes, hours or days"
          style={{ width: "auto" }}
          value={unit}
          options={UNITS}
          onChange={(event) => {
            const next = event.target.value as DelayUnit;
            setUnit(next);
            setDelay(amount, next);
          }}
        />
        <Button size="sm" variant="ghost" icon="close" onClick={() => onChange(undefined)}>Do it at once</Button>
      </Row>
      <Stack gap={1} role="group" aria-label="Cancel it if, by then">
        <span className="ui-muted">Cancel it if, by then:</span>
        <Row gap={4}>
          {CANCEL.map((reason) => (
            <Checkbox
              key={reason.value}
              label={reason.label}
              checked={value.cancelIf.includes(reason.value)}
              onChange={(event) => onChange({ ...value, cancelIf: CANCEL.map((entry) => entry.value).filter((entry) => (entry === reason.value ? event.target.checked : value.cancelIf.includes(entry))) })}
            />
          ))}
        </Row>
      </Stack>
    </Stack>
  );
}
