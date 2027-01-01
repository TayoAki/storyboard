"use client";

import { useRouter } from "next/navigation";
import { apiRequest, useApi, useConfirm, useToast } from "@/components/ui";
import { describeSenders } from "./types";

type SenderRef = { id: string; email: string };

type Action = "keep" | "unsubscribe" | "reset" | "block" | "unblock";
type Started = { asked: string[]; needYou: string[]; stopped: string[]; skipped: { email: string; reason: string }[] };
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
  const router = useRouter();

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

  /** `name`: what the run is called, such as the category. `ask: false` when the person has already said so. */
  async function archive(senders: SenderRef[], { ask = true, action = "archive", name }: { ask?: boolean; action?: "archive" | "mark_read"; name?: string } = {}): Promise<boolean> {
    if (senders.length === 0) return false;
    const who = describeSenders(senders);
    const ok = !ask || await confirm({
      title: `Archive the emails from ${who}?`,
      message: "Every email from them that this app has handled moves out of your inbox. Nothing is deleted, and you can undo the whole run.",
      confirmLabel: "Archive",
    });
    if (!ok) return false;
    const result = await api.run<{ total: number }>("/api/senders/archive", { body: { ids: senders.map((s) => s.id), action, name } });
    if (!result.ok) {
      toast.error(action === "mark_read" ? "Could not mark them read" : "Could not start archiving", result.error);
      return false;
    }
    toast.success(`${action === "mark_read" ? "Marking" : "Archiving"} ${name ?? `the emails from ${who}`}${action === "mark_read" ? " read" : ""}`, "You can undo it above the list.");
    return true;
  }

  /** Sets them back to undecided and takes the archiving back, which can only be reversed once it has finished. */
  async function takeBack(senders: SenderRef[], stopped: string[], batchId: string | null) {
    const ids = senders.map((sender) => sender.id);
    await api.run("/api/senders/actions", { body: { ids, action: "reset" }, refresh: false });
    if (stopped.length > 0) await api.run("/api/senders/actions", { body: { ids: stopped, action: "unblock" }, refresh: false });
    let back = !batchId;
    for (let attempt = 0; batchId && !back && attempt < 8; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1000));
      back = (await apiRequest(`/api/senders/archive/${batchId}/undo`, { method: "POST" })).ok;
    }
    if (back) toast.success(`${describeSenders(senders)} set back to undecided`);
    else toast.error("The older emails are still archived", "Put them back above the list.");
    router.refresh();
  }

  const archived = async (senders: SenderRef[], wanted: boolean) => {
    const batch = wanted ? await api.run<{ id: string; total: number }>("/api/senders/archive", { body: { ids: senders.map((sender) => sender.id) }, refresh: false }) : null;
    return batch?.ok ? batch.data : null;
  };
  const beingArchived = (total: number) => (total > 0 ? `${total.toLocaleString("en")} older email${total === 1 ? " is" : "s are"} being archived.` : "");

  /** One press for one sender or many: the app asks those it can, and says what became of the rest. One undo for all of it. */
  async function unsubscribe(senders: SenderRef[], alsoArchive: boolean): Promise<boolean> {
    if (senders.length === 0) return false;
    const result = await api.run<Started>("/api/senders/unsubscribe", { body: { ids: senders.map((sender) => sender.id) }, refresh: false });
    if (!result.ok) {
      toast.error("That did not work", result.error);
      return false;
    }
    const { asked, needYou, stopped, skipped } = result.data;
    const batch = await archived(senders, alsoArchive);
    const one = senders.length === 1;
    const left = [
      needYou.length > 0 && `${needYou.length} ${needYou.length === 1 ? "has" : "have"} only a page: finish above the list.`,
      stopped.length - skipped.length > 0 && `${stopped.length - skipped.length} ${stopped.length - skipped.length === 1 ? "offers" : "offer"} no way out, so their new mail skips your inbox.`,
      skipped.length > 0 && `${skipped.length} could not be stopped.`,
      beingArchived(batch?.total ?? 0),
    ].filter(Boolean).join(" ");
    toast({
      title: asked.length > 0 ? `Unsubscribing from ${one ? senders[0]!.email : `${asked.length} sender${asked.length === 1 ? "" : "s"}`}` : one ? `${senders[0]!.email} is done` : `${senders.length} senders are done`,
      description: left || undefined, tone: "good",
      action: { label: "Undo", onClick: () => void takeBack(senders, stopped, batch?.id ?? null) },
    });
    router.refresh();
    return true;
  }

  /**
   * After the person opened the sender's unsubscribe page themselves: mark it
   * done, and archive what the sender already sent if asked. One undo for both.
   */
  async function unsubscribed(sender: SenderRef, alsoArchive: boolean): Promise<boolean> {
    const marked = await api.run<ActionResult>("/api/senders/actions", { body: { ids: [sender.id], action: "unsubscribe" }, refresh: false });
    if (!marked.ok) {
      toast.error("It was not marked as unsubscribed", marked.error);
      return false;
    }
    const batch = await archived([sender], alsoArchive);
    toast({
      title: `Marked ${sender.email} as unsubscribed`,
      description: `${beingArchived(batch?.total ?? 0)} Finish on the page that opened.`.trim(),
      tone: "good",
      action: { label: "Undo", onClick: () => void takeBack([sender], [], batch?.id ?? null) },
    });
    router.refresh();
    return true;
  }

  /** Their new emails skip the inbox from now on; what is there goes too, if asked. */
  async function stop(senders: SenderRef[], alsoArchive: boolean): Promise<boolean> {
    if (!(await act(senders, "block"))) return false;
    if (alsoArchive) await api.run("/api/senders/archive", { body: { ids: senders.map((s) => s.id) } });
    return true;
  }

  return { act, archive, stop, unsubscribe, unsubscribed, busy: api.busy };
}

export type SenderActions = ReturnType<typeof useSenderActions>;
