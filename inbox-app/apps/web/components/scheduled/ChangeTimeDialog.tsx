"use client";

import { useState } from "react";
import { Button, DateTimePicker, Dialog, Field, NumberInput, Row, SegmentedControl, Select, Stack, toLocalDateTime } from "@/components/ui";
import type { Schedulable } from "./useSchedule";

const MAX_DAYS = 90;

function presets(now: Date): { label: string; at: Date }[] {
  const at = (days: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(9, 0, 0, 0);
    return date;
  };
  return [
    { label: "In 1 hour", at: new Date(now.getTime() + 3_600_000) },
    { label: "Tomorrow, 9:00", at: at(1) },
    { label: "Next Monday, 9:00", at: at((8 - now.getDay()) % 7 || 7) },
    { label: "In a week, 9:00", at: at(7) },
  ];
}

/** Choose a new time for one scheduled action, or for many: all at the same moment, or each moved by the same amount. */
export function ChangeTimeDialog({ actions, busy, onClose, onMove }: { actions: Schedulable[]; busy: boolean; onClose: () => void; onMove: (to: (action: Schedulable) => Date) => void }) {
  const [now] = useState(() => new Date());
  const many = actions.length > 1;
  const [mode, setMode] = useState<"same" | "shift">("same");
  const [value, setValue] = useState(() => toLocalDateTime(many ? presets(now)[1]!.at : new Date(Math.max(Date.parse(actions[0]!.runAt), now.getTime() + 3_600_000))));
  const [amount, setAmount] = useState("1");
  const [unit, setUnit] = useState("days");

  const shift = Number(amount) * (unit === "days" ? 86_400_000 : 3_600_000);
  const badShift = !Number.isInteger(Number(amount)) || Number(amount) < 1;
  const chosen = value ? new Date(value) : null;
  const limits = { min: toLocalDateTime(now), max: toLocalDateTime(new Date(now.getTime() + MAX_DAYS * 86_400_000)) };
  const badTime = !chosen || Number.isNaN(chosen.getTime()) || chosen <= now || value > limits.max;

  return (
    <Dialog
      open
      onClose={onClose}
      title={many ? `Change the time of ${actions.length} actions` : "Change the time"}
      description="Anything that would cancel them still applies. Times are in your own time zone, up to 90 days ahead."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" icon="clock" loading={busy} disabled={mode === "same" ? badTime : badShift} onClick={() => onMove(mode === "same" ? () => chosen! : (action) => new Date(Math.max(Date.parse(action.runAt), Date.now()) + shift))}>
            Save the new time
          </Button>
        </>
      }
    >
      <Stack gap={4}>
        {many && <SegmentedControl label="How to move them" value={mode} onChange={(next) => setMode(next as "same" | "shift")} options={[{ value: "same", label: "All at one time" }, { value: "shift", label: "Each later by" }]} />}
        {mode === "same" ? (
          <>
            <Row role="group" aria-label="Quick choices">
              {presets(now).map((preset) => (
                <Button key={preset.label} size="sm" onClick={() => setValue(toLocalDateTime(preset.at))}>
                  {preset.label}
                </Button>
              ))}
            </Row>
            <Field label="Run at">
              <DateTimePicker value={value} onChange={setValue} min={limits.min} max={limits.max} />
            </Field>
          </>
        ) : (
          <Row align="end">
            <Field label="Move each by" error={badShift ? "Enter a whole number, 1 or more." : undefined}>
              <NumberInput min={1} max={2160} value={amount} onChange={(event) => setAmount(event.target.value)} />
            </Field>
            <Field label="Unit">
              <Select value={unit} onChange={(event) => setUnit(event.target.value)} options={[{ value: "days", label: "Days later" }, { value: "hours", label: "Hours later" }]} />
            </Field>
          </Row>
        )}
      </Stack>
    </Dialog>
  );
}
