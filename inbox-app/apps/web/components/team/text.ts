import type { ConversationStatus, TeamEvent } from "@app/db";
import type { IconName, Tone } from "@/components/ui";
import { describeAction } from "@/lib/labels";

/** Words of the team screens. Plain data in, plain words out. */

export const STATUS: Record<ConversationStatus, { label: string; tone: Tone; about: string }> = {
  open: { label: "Open", tone: "info", about: "Someone here has to do something." },
  waiting: { label: "Waiting on them", tone: "warn", about: "We answered; the next move is theirs. New mail opens it again." },
  done: { label: "Done", tone: "good", about: "Nothing left to do. New mail opens it again." },
};
export const STATUS_OPTIONS = (["open", "waiting", "done"] as const).map((value) => ({ value, label: STATUS[value].label }));
export const ROLE_TONE: Record<string, Tone> = { owner: "accent", admin: "info", member: "good", viewer: "neutral" };
export const VIA: Record<string, string> = { app: "in the app", api: "with an API key", telegram: "from Telegram" };

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const teamThreadHref = (threadId: string) => `/team/conversations/${encodeURIComponent(threadId)}`;

const STOPPED: [string, string, string?][] = [["sends", "scheduled email cancelled", "scheduled emails cancelled"], ["changes", "queued change stopped", "queued changes stopped"], ["approvals", "approval withdrawn", "approvals withdrawn"], ["keys", "API key revoked", "API keys revoked"], ["chats", "Telegram chat unlinked", "Telegram chats unlinked"], ["conversations", "conversation unassigned", "conversations unassigned"], ["invitations", "invitation withdrawn", "invitations withdrawn"]];
export const stoppedWords = (detail: Record<string, number>) => STOPPED.filter(([key]) => detail[key]).map(([key, one, many]) => plural(detail[key]!, one, many)).join(", ");

const POLICY_WORDS: Record<string, string> = { name: "the team’s name", send: "who may send", rules: "who may change rules", replies: "who may change saved replies" };

/** One line of the log: what happened, its icon and colour. */
export function eventWords(event: TeamEvent): { title: string; detail?: string; tone: Exclude<Tone, "accent">; icon: IconName } {
  const who = event.actorName ?? "The app";
  const whom = event.subjectName ?? "someone";
  const self = event.actorId !== null && event.actorId === event.subjectId;
  const { detail } = event;
  const action = () => describeAction(String(detail.type ?? ""), {}).toLowerCase();
  switch (event.kind) {
    case "invited": return { title: `${who} invited ${detail.email ?? "someone"} as ${detail.role}`, tone: "info", icon: "mail" };
    case "invitation_revoked": return { title: `${who} withdrew an invitation${detail.email ? ` for ${detail.email}` : ""}`, tone: "neutral", icon: "close" };
    case "joined": return { title: `${whom} joined as ${detail.role}`, tone: "good", icon: "user" };
    case "role_changed": return { title: `${who} changed ${whom} from ${detail.from} to ${detail.to}`, tone: "warn", icon: "shield" };
    case "removed": return { title: `${who} removed ${whom}`, tone: "bad", icon: "x-circle" };
    case "left": return { title: `${whom} left the team`, tone: "warn", icon: "arrow-right" };
    case "ownership_moved": return { title: `${who} handed ownership to ${whom}`, tone: "warn", icon: "key" };
    case "work_stopped": return { title: `Stopped what ${whom} had in progress`, detail: stoppedWords(detail as Record<string, number>), tone: "warn", icon: "alert" };
    case "handed_over": return { title: `${who} gave ${plural(Number(detail.count ?? 0), "conversation")} to ${whom}`, tone: "info", icon: "arrow-right" };
    case "assigned": return { title: self ? `${who} took a conversation` : `${who} assigned a conversation to ${whom}`, tone: "info", icon: "user" };
    case "unassigned": return { title: `${who} took a conversation off ${self ? "their own list" : whom}`, tone: "neutral", icon: "user" };
    case "status_changed": {
      const to = STATUS[detail.to as ConversationStatus]?.label ?? String(detail.to);
      return detail.because === "new_mail" ? { title: "New mail opened a conversation again", tone: "info", icon: "mail" }
        : detail.because === "reply_sent" ? { title: "A reply went out, so a conversation is now waiting on them", tone: "neutral", icon: "send" }
        : { title: `${who} set a conversation to “${to}”`, tone: detail.to === "done" ? "good" : "neutral", icon: detail.to === "done" ? "check" : "clock" };
    }
    case "commented": return { title: `${who} commented`, tone: "neutral", icon: "edit" };
    case "comment_edited": return { title: `${who} changed a comment`, tone: "neutral", icon: "edit" };
    case "comment_deleted": return { title: `${who} deleted a comment`, tone: "neutral", icon: "trash" };
    case "approved": return { title: `${who} approved: ${action()}`, detail: VIA[detail.via], tone: "good", icon: "check" };
    case "approved_first": return { title: `${who} approved: ${action()}. One more person has to`, detail: VIA[detail.via], tone: "info", icon: "check" };
    case "rejected": return { title: `${who} rejected: ${action()}`, detail: VIA[detail.via], tone: "neutral", icon: "close" };
    case "settings_changed": return { title: `${who} changed ${(detail.changed as string[] ?? []).map((key) => POLICY_WORDS[key] ?? key).join(", ")}`, tone: "info", icon: "settings" };
    case "rule_locked": return { title: `${who} locked the rule “${detail.name}”`, tone: "warn", icon: "lock" };
    case "rule_unlocked": return { title: `${who} unlocked the rule “${detail.name}”`, tone: "neutral", icon: "lock" };
    case "approval_rule_added": return { title: `${who} added an approval rule`, tone: "info", icon: "check-circle" };
    case "approval_rule_changed": return { title: `${who} changed the approval rules`, tone: "info", icon: "check-circle" };
    case "approval_rule_removed": return { title: `${who} removed an approval rule`, tone: "neutral", icon: "trash" };
    default: return { title: event.kind, tone: "neutral", icon: "dot" };
  }
}
