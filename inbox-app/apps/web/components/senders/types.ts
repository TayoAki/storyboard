import type { ArchiveBatch, Sender, SenderCategory, SenderDetail } from "@app/db";

type Time = Date | string;

/** A sender as a client component sees it: dates may have crossed the wire as text. */
export type SenderRow = Omit<Sender, "firstSeenAt" | "lastSeenAt" | "category"> & {
  firstSeenAt: Time;
  lastSeenAt: Time;
  category: (Omit<SenderCategory, "assignedAt"> & { assignedAt: Time }) | null;
};

export type BatchRow = Omit<ArchiveBatch, "createdAt" | "finishedAt" | "undoneAt"> & { createdAt: Time; finishedAt: Time | null; undoneAt: Time | null };

export type DetailData = {
  sender: SenderRow;
  emails: (Omit<SenderDetail["emails"][number], "at"> & { at: Time })[];
  rules: SenderDetail["rules"];
  weeks: { start: Time; count: number }[];
};

export const displayName = (sender: { name: string | null; email: string }) => sender.name || sender.email;

export const time = (value: Time) => new Date(value).getTime();

const DAY = 24 * 60 * 60 * 1000;
export const daysSince = (value: Time) => (Date.now() - time(value)) / DAY;

/** "news@brand.test" for one sender, "3 senders" for several. */
export const describeSenders = (senders: { email: string }[]) => (senders.length === 1 ? senders[0]!.email : `${senders.length} senders`);
