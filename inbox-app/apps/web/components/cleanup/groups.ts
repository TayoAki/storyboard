import type { Category, Sender, SenderVolume } from "@app/db";

export type GroupSender = { id: string; email: string; name: string | null; /** Still in the inbox. */ inbox: number; unread: number; emails: number };
export type SenderGroup = { id: string | null; name: string; color: string; senders: GroupSender[] };
export type BulkChoice = "archive" | "mark_read";

export const NO_CATEGORY = "No category";

/** What is left to do for a sender. */
export const left = (sender: GroupSender, action: BulkChoice) => (action === "archive" ? sender.inbox : sender.unread);

/** The senders by category: in the order of the categories, each with its busiest first. Empty categories are left out. */
export function grouped(categories: Pick<Category, "id" | "name" | "color">[], senders: Pick<Sender, "id" | "email" | "name" | "category">[], volumes: Record<string, SenderVolume>): SenderGroup[] {
  const groups = new Map<string | null, SenderGroup>([...categories.map((item) => [item.id, { id: item.id, name: item.name, color: item.color, senders: [] }] as [string, SenderGroup]), [null, { id: null, name: NO_CATEGORY, color: "grey", senders: [] }]]);
  for (const { id, email, name, category } of senders) {
    const volume = volumes[id];
    if (!volume) continue;
    (groups.get(category?.id ?? null) ?? groups.get(null)!).senders.push({ id, email, name, inbox: volume.inbox, unread: volume.unread, emails: volume.emails });
  }
  for (const group of groups.values()) group.senders.sort((a, b) => b.emails - a.emails || a.email.localeCompare(b.email));
  return [...groups.values()].filter((group) => group.senders.length > 0);
}
