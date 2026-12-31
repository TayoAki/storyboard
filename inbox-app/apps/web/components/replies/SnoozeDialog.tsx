"use client";

import { useState } from "react";
import { Button, Dialog, Field, Input, Row, Stack } from "@/components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
/** The value format of <input type="datetime-local">, in the reader's own time zone. */
const toLocalInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

function presets(now: Date): { label: string; at: Date }[] {
  const at = (days: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date;
  };
  const untilMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { label: "In 3 hours", at: new Date(now.getTime() + 3 * 3_600_000) },
    { label: "Tomorrow morning", at: at(1, 8) },
    { label: "In 3 days", at: at(3, 8) },
    { label: "Next Monday", at: at(untilMonday, 8) },
  ];
}

/** Pick when a conversation should come back to the list. */
export function SnoozeDialog({ subject, busy, onPick, onClose }: { subject: string; busy: boolean; onPick: (until: Date) => void; onClose: () => void }) {
  const [now] = useState(() => new Date());
  const [custom, setCustom] = useState(() => toLocalInput(new Date(now.getTime() + 86_400_000)));
  const chosen = custom ? new Date(custom) : null;
  const problem = !chosen || Number.isNaN(chosen.getTime()) ? "Pick a date and time." : chosen.getTime() <= Date.now() ? "Pick a time in the future." : null;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Snooze until"
      description={`“${subject}” leaves the list and comes back by itself at the time you pick.`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="clock" loading={busy} disabled={problem !== null} onClick={() => chosen && onPick(chosen)}>
            Snooze
          </Button>
        </>
      }
    >
      <Stack gap={4}>
        <Row role="group" aria-label="Quick choices">
          {presets(now).map((preset) => (
            <Button key={preset.label} size="sm" disabled={busy} onClick={() => onPick(preset.at)}>
              {preset.label}
            </Button>
          ))}
        </Row>
        <Field label="Or pick a date and time" error={custom && problem ? problem : undefined}>
          <Input type="datetime-local" value={custom} min={toLocalInput(now)} onChange={(event) => setCustom(event.target.value)} />
        </Field>
      </Stack>
    </Dialog>
  );
}
