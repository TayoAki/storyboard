// Turns the record of a conversation into sentences. Plain data in, plain data out.
import type { ReplyHistoryEvent } from "@app/db";

export const STATE_TEXT: Record<string, string> = { needs_reply: "Needs your reply", waiting: "Waiting on them", unclassified: "Not checked", closed: "Done" };
export const STATE_TONE = { needs_reply: "warn", waiting: "info", unclassified: "neutral", closed: "good" } as const;
export const CLOSED_TEXT: Record<string, string> = {
  answered: "They answered.", done: "You marked it done.", not_needed: "You said no reply is needed.", no_reply_expected: "Their last email does not need an answer.", conversation_closed: "Your last email ended the conversation.",
};

type Line = { title: string; tone: "neutral" | "good" | "warn" | "info"; icon: "mail" | "reply" | "refresh" | "check" | "undo" | "clock" | "bell" | "info" };

export function eventLine(event: ReplyHistoryEvent): Line {
  const now = STATE_TEXT[event.toState] ?? event.toState;
  const moved = event.fromState !== event.toState;
  const status = moved ? `now “${now}”` : `still “${now}”`;
  switch (event.kind) {
    case "message_in": return { title: `They wrote: ${status}`, tone: moved ? STATE_TONE[event.toState] : "neutral", icon: "mail" };
    case "message_out": return { title: `You wrote: ${status}`, tone: moved ? STATE_TONE[event.toState] : "neutral", icon: "reply" };
    case "rechecked": return { title: `Checked again: ${status}`, tone: STATE_TONE[event.toState], icon: "refresh" };
    case "user_closed": return { title: "You closed it", tone: "good", icon: "check" };
    case "user_reopened": return { title: `You put it back: ${status}`, tone: "info", icon: "undo" };
    case "snoozed": return { title: "You snoozed it", tone: "neutral", icon: "clock" };
    case "woken": return { title: "You ended the snooze", tone: "neutral", icon: "clock" };
    case "reminded": return { title: "Reminder", tone: "warn", icon: "bell" };
    case "started": return { title: `History starts here: “${now}”`, tone: "neutral", icon: "info" };
  }
}
