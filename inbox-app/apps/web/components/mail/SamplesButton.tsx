"use client";

import { Button, useConfirm } from "@/components/ui";
import { useSave } from "./useSave";

/** Sandbox mailboxes only: examples for every mail screen at once. */
export function SamplesButton() {
  const confirm = useConfirm();
  const { save, busy, problem } = useSave();
  const fill = async () => {
    const yes = await confirm({ title: "Fill with sample data?", message: "Adds made-up emails (formatted ones, one with a misleading link, large and old ones, one in Portuguese), two inbox tabs, two saved searches, a signature, a second sender name, a snoozed conversation, a past absence and a blocked sender. What is there already stays. Nothing reaches a real person.", confirmLabel: "Fill" });
    if (yes) void save("/api/mail/extras-sample", { body: {} }, { done: "Sample data added" });
  };
  return <>{problem && <span className="ui-error" role="alert">{problem}</span>}<Button icon="flask" loading={busy} onClick={() => void fill()}>Fill with sample data</Button></>;
}
