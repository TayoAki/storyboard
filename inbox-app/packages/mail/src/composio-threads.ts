import { makeSnippet, type Address, type Message } from "@app/core";
import { labelIdsOf, sizeOf } from "./composio-parse";
import type { ThreadSummary, ThreadView } from "./provider";

/** Gmail search terms for each view. "archived" is narrowed further from the messages returned. */
export const VIEW_QUERY: Record<ThreadView, string> = {
  inbox: "in:inbox",
  archived: "-in:inbox -in:sent -in:drafts -in:chats",
  sent: "in:sent",
  drafts: "in:drafts",
  starred: "is:starred",
  trash: "in:trash",
  all: "-in:chats",
};

/** Is this message, as Gmail gave it, in the trash? */
export const inTrash = (item: any): boolean => labelIdsOf(item)?.includes("TRASH") === true;

/** One line of the conversation list, from the messages of a Gmail thread. */
export function summarizeThread(ownerEmail: string, threadId: string, all: Message[], draftIds: Set<string>, fallbackSnippet: string): ThreadSummary {
  const owner = ownerEmail.toLowerCase();
  const sorted = [...all].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  const messages = sorted.filter((m) => !draftIds.has(m.id));
  const newest = messages[messages.length - 1] ?? sorted[sorted.length - 1];
  const participants: Address[] = [];
  const add = (address: Address) => {
    if (address.email && address.email !== owner && !participants.some((p) => p.email === address.email)) participants.push(address);
  };
  for (const m of messages.length > 0 ? messages : sorted) {
    add(m.from);
    for (const email of [...m.to, ...(m.cc ?? [])]) add({ email });
  }
  return {
    threadId,
    participants,
    subject: newest?.subject ?? "",
    snippet: newest?.snippet || makeSnippet(newest?.bodyText) || fallbackSnippet,
    latestAt: sorted[sorted.length - 1]?.receivedAt ?? new Date(0),
    messageCount: messages.length,
    unread: messages.some((m) => !m.isOutbound && m.isRead === false),
    starred: sorted.some((m) => m.isStarred),
    labels: [...new Set(sorted.flatMap((m) => m.labels ?? []))].sort(),
    hasDraft: draftIds.size > 0,
  };
}

/** How large a conversation is and how many files it has, where every message says so. */
export function sizeAndFiles(items: any[], messages: Message[]): Pick<ThreadSummary, "size" | "files"> {
  const sizes = items.map(sizeOf);
  return {
    ...(sizes.every((size) => size !== null) ? { size: sizes.reduce<number>((sum, size) => sum + size!, 0) } : {}),
    ...(messages.every((message) => message.attachments) ? { files: messages.reduce((sum, message) => sum + message.attachments!.length, 0) } : {}),
  };
}
