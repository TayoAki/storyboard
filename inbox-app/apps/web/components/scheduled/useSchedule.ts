"use client";

import type { ScheduledAction } from "@app/db";
import { useApi, useConfirm, useToast } from "@/components/ui";
import { actionName, recipientOf } from "./text";

/** What the controls need to know about a scheduled action. */
export type Schedulable = Pick<ScheduledAction, "id" | "type" | "tier" | "params" | "runAt" | "fromEmail">;
type Change = { id: string; change: "cancel" | "run_now" } | { id: string; change: "reschedule"; runAt: string };
type Response = { done: number; failed: number; results: { id: string; ok: boolean; message?: string }[] };

const things = (count: number) => `${count} ${count === 1 ? "action" : "actions"}`;

/** Cancel, run now and move, for one scheduled action or many. Each returns the ids that could not be changed, or null when nothing was sent. */
export function useSchedule() {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();

  async function send(items: Change[], done: string, detail: string, problem: string): Promise<string[] | null> {
    const failed: string[] = [];
    let message: string | undefined;
    // The route takes at most 200 at a time.
    for (let start = 0; start < items.length; start += 200) {
      const part = items.slice(start, start + 200);
      const result = await api.run<Response>("/api/scheduled/bulk", { body: { items: part } });
      if (!result.ok) {
        message ??= `${result.error} It is safe to try again.`;
        failed.push(...part.map((item) => item.id));
        continue;
      }
      for (const entry of result.data.results) if (!entry.ok) { failed.push(entry.id); message ??= entry.message; }
    }
    const worked = items.length - failed.length;
    if (worked > 0) toast.success(`${done} ${things(worked)}`, detail);
    if (failed.length > 0) toast.error(`${things(failed.length)} could not be ${problem}`, message);
    return failed;
  }

  return {
    busy: api.busy,
    async cancel(actions: Schedulable[]) {
      const one = actions.length === 1 ? actionName(actions[0]!) : null;
      const ok = await confirm({
        title: one ? `Cancel “${one}”?` : `Cancel ${things(actions.length)}?`, message: `${one ? "It" : "They"} will not run. The ${one ? "email stays" : "emails stay"} as ${one ? "it is" : "they are"}.`,
        confirmLabel: one ? "Cancel the action" : `Cancel ${actions.length}`, cancelLabel: "Keep", danger: true,
      });
      return ok ? send(actions.map(({ id }) => ({ id, change: "cancel" })), "Cancelled", "It will not run.", "cancelled") : null;
    },
    async runNow(actions: Schedulable[]) {
      const sending = actions.filter((action) => action.tier >= 2);
      if (sending.length > 0 || actions.length > 1) {
        const to = [...new Set(sending.map(recipientOf).filter(Boolean))];
        const ok = await confirm({
          title: `Run ${things(actions.length)} now?`,
          message: sending.length > 0 ? `${sending.length === 1 ? "This sends an email" : `${sending.length} of these send an email`}${to.length ? ` to ${to.slice(0, 5).join(", ")}${to.length > 5 ? ` and ${to.length - 5} more` : ""}` : ""}. A sent email cannot be undone.` : "Each one can be undone afterwards from Activity.",
          confirmLabel: sending.length > 0 ? "Run now and send" : "Run now",
        });
        if (!ok) return null;
      }
      return send(actions.map(({ id }) => ({ id, change: "run_now" })), "Running", "Anything that would cancel it is still checked first.", "run");
    },
    /** `to` gives each action its new time. */
    move: (actions: Schedulable[], to: (action: Schedulable) => Date) => send(actions.map((action) => ({ id: action.id, change: "reschedule", runAt: to(action).toISOString() })), "Moved", "The new time is saved.", "moved"),
  };
}
