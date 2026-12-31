"use client";

import { useState } from "react";
import { useMailRights } from "@/components/mail/Rights";
import { Button, Field, NumberInput, Row, useToast } from "@/components/ui";
import { requestJson } from "./http";

/** How long "Undo send" stays available after pressing Send: 0 to 30 seconds, kept for the account. */
export function UndoSetting({ value, onSaved }: { value: number; onSaved?: (seconds: number) => void }) {
  const toast = useToast();
  const { mailbox } = useMailRights();
  const [saved, setSaved] = useState(value);
  const [text, setText] = useState(String(value));
  const [busy, setBusy] = useState(false);
  const seconds = Number(text);
  const valid = text.trim() !== "" && Number.isInteger(seconds) && seconds >= 0 && seconds <= 30;

  async function save() {
    if (!valid) return;
    setBusy(true);
    const reply = await requestJson("/api/mail/compose/settings", { method: "PUT", body: { undoSeconds: seconds } });
    setBusy(false);
    if (!reply.ok) return toast.error("Could not save the undo time", reply.error ?? undefined);
    setSaved(seconds);
    onSaved?.(seconds);
    toast.success(seconds === 0 ? "Emails now send at once, with no undo" : `You now have ${seconds} seconds to undo a send`);
  }

  if (!mailbox) return <p className="ui-muted" style={{ margin: 0 }}>{saved === 0 ? "Emails leave at once, with no undo." : `There are ${saved} seconds to undo a send.`} The owner and admins can change this.</p>;
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Row gap={2} align="end">
        <div style={{ width: 200 }}>
          <Field label="Seconds to undo a send" hint="0 to 30. With 0 an email leaves at once." error={valid ? undefined : "Enter a whole number from 0 to 30."}>
            <NumberInput min={0} max={30} step={1} value={text} onChange={(event) => setText(event.target.value)} />
          </Field>
        </div>
        <Button type="submit" loading={busy} disabled={!valid || seconds === saved}>Save</Button>
      </Row>
    </form>
  );
}
