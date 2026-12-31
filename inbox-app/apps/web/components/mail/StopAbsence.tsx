"use client";

import { Button, useConfirm } from "@/components/ui";
import { useSave } from "./useSave";

export function StopAbsence({ id, planned }: { id: string; planned: boolean }) {
  const confirm = useConfirm();
  const { save, busy, problem } = useSave();
  const stop = async () => {
    const yes = await confirm({ title: planned ? "Cancel this absence?" : "Turn the vacation reply off?", message: planned ? "No replies will be sent for it." : "No more replies are sent. The ones already sent stay in the record.", confirmLabel: planned ? "Cancel it" : "Turn it off", cancelLabel: "Keep it", danger: true });
    if (yes) void save(`/api/mail/absences/${encodeURIComponent(id)}`, { method: "DELETE" }, { done: planned ? "Cancelled" : "The vacation reply is off" });
  };
  return <>{problem && <span className="ui-error" role="alert">{problem}</span>}<Button variant="danger" loading={busy} onClick={() => void stop()}>{planned ? "Cancel it" : "Turn it off"}</Button></>;
}
