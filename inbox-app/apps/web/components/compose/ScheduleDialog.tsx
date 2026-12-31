"use client";

import { useState } from "react";
import { Button, DateTimePicker, Dialog, Field, Row, Stack, toLocalDateTime } from "@/components/ui";
import { MAX_AHEAD_MS, scheduleProblem } from "./checks";

const HOUR = 60 * 60 * 1000;

/** "Send later": pick when. Used by the composer and to reschedule from the outbox. */
export function ScheduleDialog({ open, title = "Send later", confirmLabel = "Schedule", busy, onClose, onChoose }: { open: boolean; title?: string; confirmLabel?: string; busy?: boolean; onClose: () => void; onChoose: (when: Date) => void }) {
  return (
    <Dialog open={open} onClose={onClose} title={title} description="The email waits in the outbox until then. You can cancel or move it any time before." size="sm">
      {open && <ScheduleForm confirmLabel={confirmLabel} busy={busy} onClose={onClose} onChoose={onChoose} />}
    </Dialog>
  );
}

function ScheduleForm({ confirmLabel, busy, onClose, onChoose }: { confirmLabel: string; busy?: boolean; onClose: () => void; onChoose: (when: Date) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const now = new Date();
  const quick = (ms: number) => {
    setValue(toLocalDateTime(new Date(Date.now() + ms)));
    setError(null);
  };
  const tomorrowEight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0);
  const submit = () => {
    const problem = scheduleProblem(value);
    setError(problem);
    if (!problem) onChoose(new Date(value));
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <Stack gap={4}>
        <Row gap={2}>
          <Button size="sm" onClick={() => quick(HOUR)}>In 1 hour</Button>
          <Button size="sm" onClick={() => quick(3 * HOUR)}>In 3 hours</Button>
          {tomorrowEight.getTime() - now.getTime() <= MAX_AHEAD_MS && <Button size="sm" onClick={() => { setValue(toLocalDateTime(tomorrowEight)); setError(null); }}>Tomorrow at 8:00</Button>}
        </Row>
        <Field label="Send at" hint="Your local time. Up to 24 hours from now." error={error ?? undefined}>
          <DateTimePicker value={value} onChange={(next) => { setValue(next); setError(null); }} min={toLocalDateTime(now)} max={toLocalDateTime(new Date(now.getTime() + MAX_AHEAD_MS))} stepMinutes={1} />
        </Field>
        <Row justify="end" gap={2}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" icon="clock" loading={busy}>{confirmLabel}</Button>
        </Row>
      </Stack>
    </form>
  );
}
