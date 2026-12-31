"use client";

import { SNOOZE_CHOICES } from "@app/core";
import { useState } from "react";
import { apiRequest, Button, DateTimePicker, Dialog, Field, Row, Stack, toLocalDateTime, useToast } from "@/components/ui";

export type SnoozeTarget = { threadId: string; subject?: string; who?: string };
type Props = {
  open: boolean;
  onClose: () => void;
  /** Conversations to put aside, or one that is snoozed already and gets another time. */
  targets: SnoozeTarget[] | { snoozeId: string; subject: string };
  /** Called once the server has it, with the batch that takes them out of the inbox. */
  onDone: (batchId: string | null) => void;
};

/** When should it come back? Ready-made times are in the account's time zone, a chosen one in this device's. */
export function SnoozeDialog({ open, onClose, targets, onDone }: Props) {
  const toast = useToast();
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const many = Array.isArray(targets) ? targets.length : 1;
  const subject = Array.isArray(targets) ? targets[0]?.subject : targets.subject;

  const send = async (body: { choice?: string; until?: string }) => {
    setBusy(true);
    setProblem(null);
    const result = Array.isArray(targets)
      ? await apiRequest<{ until: string; batchId?: string }>("/api/mail/snoozes", { body: { ...body, threads: targets.map(({ threadId, subject: title, who }) => ({ threadId, subject: title, who })) } })
      : await apiRequest<{ until: string; batchId?: string }>(`/api/mail/snoozes/${encodeURIComponent(targets.snoozeId)}`, { method: "PUT", body });
    setBusy(false);
    if (!result.ok) return setProblem(result.error);
    setWhen("");
    onClose();
    toast.success(`${many === 1 ? "It comes" : "They come"} back ${new Date(result.data.until).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`, "Sooner if somebody writes in it. Find it under Snoozed until then.");
    onDone(result.data.batchId ?? null);
  };
  const chosen = () => {
    const at = new Date(when);
    if (!when || Number.isNaN(at.getTime())) return setProblem("Choose a day and a time.");
    void send({ until: at.toISOString() });
  };

  return (
    <Dialog open={open} onClose={onClose} title="Snooze until" size="sm" description={many === 1 ? `“${subject || "(no subject)"}” leaves the inbox and comes back by itself.` : `${many} conversations leave the inbox and come back by themselves.`}>
      <Stack gap={4}>
        <Stack gap={2}>
          {SNOOZE_CHOICES.map((choice, index) => (
            <Button key={choice.id} block disabled={busy} onClick={() => void send({ choice: choice.id })} {...(index === 0 ? { "data-autofocus": true } : {})}>
              {choice.label} <span className="ui-muted">{choice.hint}</span>
            </Button>
          ))}
        </Stack>
        <Field label="Or choose a time" error={problem ?? undefined}>
          <DateTimePicker value={when} onChange={(value) => { setWhen(value); setProblem(null); }} min={toLocalDateTime(new Date())} />
        </Field>
        <Row><Button variant="primary" icon="clock" loading={busy} disabled={!when} onClick={chosen}>Snooze</Button></Row>
      </Stack>
    </Dialog>
  );
}
