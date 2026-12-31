"use client";

import { useState } from "react";
import { Button, Dialog, Field, Textarea, useApi, useToast } from "@/components/ui";
import type { ReplyItem } from "./types";

const SAMPLE = {
  mine: "Thanks for your email. Here is what you asked for. Can you confirm it works for you?",
  theirs: "Thanks, that works for us. Nothing else needed.",
};

/** Sandbox only: pretend a message was written on this conversation, to see the lists react. */
export function SimulateDialog({ item, direction, onClose }: { item: ReplyItem; direction: "mine" | "theirs"; onClose: () => void }) {
  const api = useApi();
  const toast = useToast();
  const [body, setBody] = useState(SAMPLE[direction]);
  const who = item.contactName ?? item.contactEmail;

  async function submit() {
    const result = await api.run("/api/replies/simulate", { body: { threadId: item.id, direction, body } });
    if (!result.ok) return void toast.error("Could not add the message", result.error);
    toast.success(direction === "mine" ? "Your reply was added" : "Their reply was added", "The list updates in a moment.");
    onClose();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={direction === "mine" ? "Simulate my reply" : "Simulate their reply"}
      description={
        direction === "mine"
          ? `Adds a message from you to ${who} in the sandbox mailbox, as if you had replied from your mail app. No real email is sent.`
          : `Adds a message from ${who} to the sandbox mailbox, as if they had written back.`
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={api.busy} disabled={!body.trim()} onClick={submit}>
            Add to sandbox
          </Button>
        </>
      }
    >
      <Field label="Message" hint={direction === "mine" ? "A short thank-you that asks nothing closes the conversation instead of waiting." : undefined}>
        <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={5} data-autofocus />
      </Field>
    </Dialog>
  );
}
