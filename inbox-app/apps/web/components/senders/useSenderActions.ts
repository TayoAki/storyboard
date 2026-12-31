"use client";

import { useApi, useConfirm, useToast } from "@/components/ui";
import { describeSenders } from "./types";

type SenderRef = { id: string; email: string };

type Action = "keep" | "unsubscribe" | "reset" | "block" | "unblock";
type ActionResult = { changed: number; skipped: { email: string; reason: string }[] };

const DONE: Record<Action, (who: string) => string> = {
  keep: (who) => `Keeping ${who}`,
  unsubscribe: (who) => `Marked ${who} as unsubscribed`,
  reset: (who) => `${who} set back to undecided`,
  block: (who) => `New emails from ${who} will be archived`,
  unblock: (who) => `New emails from ${who} will reach your inbox again`,
};

/** The things you can do to one sender or many, each with its confirmation and result message. */
export function useSenderActions() {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();

  async function act(senders: SenderRef[], action: Action): Promise<boolean> {
    if (senders.length === 0) return false;
    const who = describeSenders(senders);
    const result = await api.run<ActionResult>("/api/senders/actions", { body: { ids: senders.map((s) => s.id), action } });
    if (!result.ok) {
      toast.error("That did not work", result.error);
      return false;
    }
    const { skipped } = result.data;
    if (skipped.length > 0) toast.error(`${skipped.length === 1 ? skipped[0]!.email : `${skipped.length} senders`} could not be added`, skipped[0]!.reason);
    if (result.data.changed === 0) return false;
    if (action === "block") {
      toast({ title: DONE.block(who), description: "They are labelled “Unsubscribed”. You can undo each one from Activity.", tone: "good", action: { label: "Undo", onClick: () => void act(senders, "unblock") } });
    } else {
      toast.success(DONE[action](who));
    }
    return true;
  }

  async function archive(senders: SenderRef[]): Promise<boolean> {
    if (senders.length === 0) return false;
    const who = describeSenders(senders);
    const ok = await confirm({
      title: `Archive the emails from ${who}?`,
      message: "Every email from them that this app has handled moves out of your inbox. Nothing is deleted, and you can undo the whole batch from the senders screen.",
      confirmLabel: "Archive",
    });
    if (!ok) return false;
    const result = await api.run<{ total: number }>("/api/senders/archive", { body: { ids: senders.map((s) => s.id) } });
    if (!result.ok) {
      toast.error("Could not start archiving", result.error);
      return false;
    }
    toast.success(`Archiving ${result.data.total} email${result.data.total === 1 ? "" : "s"}`, "Progress is shown at the top of the senders screen.");
    return true;
  }

  return { act, archive, busy: api.busy };
}

export type SenderActions = ReturnType<typeof useSenderActions>;
