"use client";

import { useApi, useConfirm, useToast } from "@/components/ui";
import type { ReplyItem } from "./ReplyEditor";

type Target = Pick<ReplyItem, "id" | "title">;

/** Copy, archive, bring back and delete a saved reply: shared by the list and the reply's own page. */
export function useReplyActions() {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();

  /** Returns the copy's id, or null when it could not be made. */
  async function duplicate(reply: Target): Promise<string | null> {
    const result = await api.run<{ snippet: { id: string; title: string } }>(`/api/drafting/snippets/${reply.id}/duplicate`);
    if (!result.ok) {
      toast.error("Could not copy the reply", result.error);
      return null;
    }
    toast.success("Copy added", result.data.snippet.title);
    return result.data.snippet.id;
  }

  async function archive(reply: Target, archived: boolean): Promise<void> {
    const result = await api.run(`/api/drafting/snippets/${reply.id}`, { method: "PATCH", body: { archived } });
    if (!result.ok) toast.error(archived ? "Could not archive the reply" : "Could not bring the reply back", result.error);
    else if (archived) toast({ title: "Reply archived", description: "Drafts no longer use it.", action: { label: "Undo", onClick: () => void archive(reply, false) } });
    else toast.success("Reply is back in use", reply.title);
  }

  /** Asks first. Returns true when the reply is gone. `refresh: false` for a page that shows this reply and is about to be left. */
  async function remove(reply: Target, options: { refresh?: boolean } = {}): Promise<boolean> {
    if (!(await confirm({ title: `Delete “${reply.title}” for good?`, message: "The text cannot be brought back. Drafts already written keep their record of it.", confirmLabel: "Delete", danger: true }))) return false;
    const result = await api.run(`/api/drafting/snippets/${reply.id}`, { method: "DELETE", refresh: options.refresh ?? true });
    if (result.ok) toast.success("Reply deleted", reply.title);
    else toast.error("Could not delete the reply", result.error);
    return result.ok;
  }

  return { duplicate, archive, remove, busy: api.busy };
}
