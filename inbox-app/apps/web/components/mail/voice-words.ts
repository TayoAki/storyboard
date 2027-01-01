import type { Person, ThreadData } from "./types";

/** Who wrote in a conversation that is open without its row of the list. */
export const receivedFrom = (data: ThreadData): Person[] => [...new Map(data.thread.messages.filter((message) => !message.isOutbound).map((message) => [message.from.email, message.from])).values()];
export const snoozedUntil = (until: string) => `Snoozed until ${new Date(until).toLocaleString(undefined, { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
