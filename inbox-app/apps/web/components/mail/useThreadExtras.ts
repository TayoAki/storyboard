"use client";

import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui";
import { teamThreadHref } from "@/components/team/text";
import { messageHref, type MailMessage, type ThreadData } from "./types";
import { useBlockSender } from "./useBlockSender";

/** The message a reply answers: the newest one someone else sent, or the newest of all. */
export const replyTarget = (messages: MailMessage[]) => [...messages].reverse().find((message) => !message.isOutbound) ?? messages[messages.length - 1] ?? null;

/** What can be done with an open conversation besides sorting and answering it. The menu and the shortcuts share this. */
export function useThreadExtras(data: ThreadData | null) {
  const router = useRouter();
  const toast = useToast();
  const block = useBlockSender();
  const target = data && replyTarget(data.thread.messages);
  const sender = target && !target.isOutbound ? target.from.email : null;
  return {
    comment: () => data && router.push(teamThreadHref(data.thread.threadId)),
    translate: () => target && router.push(`${messageHref(target.id)}/translate`),
    /** Null when nobody else wrote in it. */
    sender,
    block: () => sender && void block(sender),
    copy: async () => {
      if (!data) return;
      const text = data.thread.messages.map((message) => `From: ${message.from.name ? `${message.from.name} <${message.from.email}>` : message.from.email}\nDate: ${new Date(message.receivedAt).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}\nSubject: ${message.subject}\n\n${message.bodyText.trim()}`).join("\n\n---\n\n");
      try {
        await navigator.clipboard.writeText(text);
        toast.success("Copied", data.thread.messages.length === 1 ? undefined : `${data.thread.messages.length} messages`);
      } catch {
        toast.error("Could not copy", "The browser did not allow it.");
      }
    },
  };
}
