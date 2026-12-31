"use client";

import { useApi, useToast } from "@/components/ui";
import { plural } from "./text";

/** Put senders in a category, choose "no category", or hand them back to rules and the AI. Each says what happened. */
export function useAssign() {
  const api = useApi();
  const toast = useToast();

  async function send(body: Record<string, unknown>, done: string): Promise<boolean> {
    const result = await api.run("/api/categories/assign", { body });
    if (result.ok) toast.success(done);
    else toast.error("That did not work", result.error);
    return result.ok;
  }
  const who = (senders: { id: string; email: string }[]) => (senders.length === 1 ? senders[0]!.email : plural(senders.length, "sender"));

  return {
    busy: api.busy,
    assign: (senders: { id: string; email: string }[], category: { id: string; name: string } | null) =>
      send({ senderIds: senders.map((s) => s.id), categoryId: category?.id ?? null }, category ? `${who(senders)} put in “${category.name}”` : `${who(senders)} set to “no category”`),
    release: (senders: { id: string; email: string }[]) => send({ senderIds: senders.map((s) => s.id), release: true }, `${who(senders)} left to your rules and AI again`),
    async sortWithAi(senders: { id: string }[]): Promise<string | null> {
      const result = await api.run<{ id: string }>("/api/categories/runs", { body: { scope: "selected", senderIds: senders.map((s) => s.id) } });
      if (!result.ok) toast.error("Could not start sorting", result.error);
      return result.ok ? result.data.id : null;
    },
  };
}
