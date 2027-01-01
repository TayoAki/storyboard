"use client";

import { useRouter } from "next/navigation";
import { apiRequest, useToast } from "@/components/ui";
import { refreshOverview } from "@/components/mail/mail-overview";

export type Choice = { id: string; name: string; color: number };
export type Before = { projectId: string | null; /** Where it was is an answer of the person's own, or a place the AI filed it in. */ settled: boolean };

/** Put a conversation in a project or in none, with an Undo on the message that follows. */
export function useFiling(onDone?: () => void) {
  const toast = useToast();
  const router = useRouter();
  const save = (threadId: string, projectId: string | null, forget = false) => apiRequest("/api/projects/threads", { method: "PUT", body: { threadId, projectId, ...(forget ? { forget } : {}) } });
  const settle = () => { refreshOverview(); onDone?.(); router.refresh(); };
  return async (threadId: string, to: { id: string; name: string } | null, before: Before): Promise<boolean> => {
    const result = await save(threadId, to?.id ?? null);
    if (!result.ok) {
      toast.error("Could not file it", result.error);
      return false;
    }
    settle();
    toast({
      title: to ? `In ${to.name}` : "In no project", tone: "good",
      action: { label: "Undo", onClick: () => void save(threadId, before.projectId, !before.projectId && !before.settled).then((undone) => (undone.ok ? settle() : toast.error("Could not undo it", undone.error))) },
    });
    return true;
  };
}
