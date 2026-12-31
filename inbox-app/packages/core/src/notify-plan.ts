import { addDays, localDay, zonedTimeToUtc } from "./digest";

/** When a notification may go out. Pure: the caller passes the time and what was sent. */

export type QuietHours = { on: boolean; start: string; end: string };
const HOUR = 3_600_000;

/** The moment quiet hours end, when `now` is inside them; otherwise null. "22:00" to "07:00" runs over midnight. */
export function quietUntil(now: Date, quiet: QuietHours, timezone: string): Date | null {
  if (!quiet.on || quiet.start === quiet.end) return null;
  const today = localDay(now, timezone);
  // The period that started yesterday may still be running.
  for (const day of [addDays(today, -1), today]) {
    const start = zonedTimeToUtc(day, quiet.start, timezone);
    const end = zonedTimeToUtc(quiet.end > quiet.start ? day : addDays(day, 1), quiet.end, timezone);
    if (now >= start && now < end) return end;
  }
  return null;
}

export type WaitingItem = {
  id: string;
  sendAfter: Date;
  /** The user asked for these to arrive together. */
  bundled: boolean;
  /** It was due earlier but had to wait (quiet hours, hourly limit, a paused channel). */
  held: boolean;
};

export type DeliveryPlan =
  | { do: "nothing" }
  | { do: "wait"; until: Date; reason: "later" | "quiet" | "limit" }
  | { do: "send"; ids: string[] };

/**
 * What a channel should do next. Asked again after every message.
 *
 * At most `cap` messages leave in any hour. When only one is left, everything
 * that is due goes into it; after that, what arrives waits for the next free
 * place and is then sent as one message.
 */
export function planDelivery(input: { now: Date; items: WaitingItem[]; sentAt: Date[]; cap: number; quietUntil: Date | null }): DeliveryPlan {
  const items = [...input.items].sort((a, b) => a.sendAfter.getTime() - b.sendAfter.getTime());
  if (items.length === 0) return { do: "nothing" };
  const due = items.filter((item) => item.sendAfter <= input.now);
  if (due.length === 0) return { do: "wait", until: items[0]!.sendAfter, reason: "later" };
  if (input.quietUntil) return { do: "wait", until: input.quietUntil, reason: "quiet" };

  const recent = input.sentAt.map((at) => at.getTime()).filter((at) => at > input.now.getTime() - HOUR).sort((a, b) => a - b);
  const free = input.cap - recent.length;
  if (free <= 0) return { do: "wait", until: new Date(recent[recent.length - input.cap]! + HOUR + 1000), reason: "limit" };

  const together = due.filter((item) => item.bundled || item.held);
  if (free === 1) return { do: "send", ids: due.map((item) => item.id) };
  return { do: "send", ids: (together.length > 0 ? together : due.slice(0, 1)).map((item) => item.id) };
}
