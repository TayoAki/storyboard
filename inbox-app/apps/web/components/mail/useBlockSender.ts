"use client";

import { apiRequest, useConfirm, useToast } from "@/components/ui";

/** Ask, then stop seeing a sender: from then on their mail is labelled and archived by the app's own rule. */
export function useBlockSender(onDone?: () => void) {
  const confirm = useConfirm();
  const toast = useToast();
  return async (email: string) => {
    const yes = await confirm({ title: `Block ${email}?`, message: "New mail from this address is labelled “Unsubscribed” and archived. It is not deleted, and the sender is not told. You can unblock them at any time.", confirmLabel: "Block", danger: true });
    if (!yes) return;
    const result = await apiRequest("/api/mail/blocked", { body: { email } });
    if (!result.ok) return void toast.error("Could not block this sender", result.error);
    toast.success(`${email} is blocked`, "The list is under Mail settings, Blocked senders.");
    onDone?.();
  };
}
