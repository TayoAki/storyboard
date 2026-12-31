"use client";

import { useState } from "react";
import { apiRequest, Button, useConfirm, useToast } from "@/components/ui";

/** Sandbox mailboxes only: adds a few hundred sample conversations so the screen can be tried. Rules do not run on them. */
export function useSampleFill(onFilled: () => void) {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const fill = async () => {
    const yes = await confirm({
      title: "Add 300 sample conversations?",
      message: "They go straight into this sandbox mailbox: made-up people, receipts, newsletters and replies, some read and some not. Rules do not run on them, and nothing reaches a real person. Doing it again adds 300 more.",
      confirmLabel: "Add sample mail",
    });
    if (!yes) return;
    setBusy(true);
    const result = await apiRequest<{ threads: number; messages: number }>("/api/mail/sample", { body: { threads: 300 } });
    setBusy(false);
    if (result.ok) {
      toast.success(`Added ${result.data.threads} sample conversations`, `${result.data.messages} messages in all.`);
      onFilled();
    } else toast.error("Could not add sample mail", result.error);
  };
  return { fill, busy };
}

export function SampleMailButton({ sample }: { sample: ReturnType<typeof useSampleFill> }) {
  return <Button icon="flask" loading={sample.busy} onClick={() => void sample.fill()}>Fill with sample mail</Button>;
}
