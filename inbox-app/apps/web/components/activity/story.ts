// Builds the timeline of one email from what is on record. Plain data in, plain data out.
import type { DecisionDetail, DetailAction, DetailEvent, DetailJob } from "@app/db";
import { describeAction, SOURCE_TEXT } from "@/lib/labels";

export type StoryTone = "neutral" | "good" | "warn" | "bad" | "info";
export type StoryItem = { key: string; at: string | null; title: string; detail?: string; tone: StoryTone; icon: string };

const EVENT_TEXT: Record<string, { title: (who: string, what: string) => string; tone: StoryTone; icon: string }> = {
  approved: { title: (who, what) => `${who} approved: ${what}`, tone: "good", icon: "check" },
  rejected: { title: (who, what) => `${who} rejected: ${what}`, tone: "neutral", icon: "close" },
  undo_requested: { title: (who, what) => `${who} asked to undo: ${what}`, tone: "info", icon: "undo" },
  retry_requested: { title: (who, what) => `${who} asked to try again: ${what}`, tone: "info", icon: "refresh" },
  confirmed_sent: { title: (who, what) => `${who} checked and confirmed it was sent: ${what}`, tone: "good", icon: "check-circle" },
  resend_requested: { title: (who, what) => `${who} checked, found it was not sent, and asked to send it: ${what}`, tone: "warn", icon: "send" },
};

function matchItem(d: DecisionDetail["decision"]): StoryItem {
  const base = { key: "match", at: d.created_at };
  if (!d.rule_name) {
    return d.status === "no_match"
      ? { ...base, title: "No rule matched", detail: d.reason, tone: "neutral", icon: "filter" }
      : { ...base, title: "Left alone", detail: d.reason, tone: "neutral", icon: "filter" };
  }
  const gone = d.rule_exists ? "" : " (this rule has since been deleted)";
  if (d.source === "model") {
    const sure = d.confidence != null ? `, ${Math.round(d.confidence * 100)}% sure` : "";
    return { ...base, title: `The AI chose the rule “${d.rule_name}”${sure}${gone}`, detail: `The model's reason: ${d.reason}`, tone: "info", icon: "zap" };
  }
  const how = d.source === "pattern" ? "a learned pattern" : d.source === "static" ? "a fixed condition" : (SOURCE_TEXT[d.source ?? ""] ?? "a rule");
  return { ...base, title: `Matched the rule “${d.rule_name}” by ${how}${gone}`, detail: `${d.reason}. No AI was involved.`.replace("..", "."), tone: "info", icon: "filter" };
}

function resultText(action: DetailAction): string | undefined {
  const result = action.result ?? {};
  if (result.confirmedByUser) return "Recorded as sent after you checked your Sent folder.";
  if (action.tier >= 2) return "Sent. An email cannot be undone.";
  if (action.type === "draft_reply") return "The draft is in your Drafts folder. Nothing was sent.";
  return undefined;
}

function actionItems(action: DetailAction, events: DetailEvent[], jobs: DetailJob[], decidedAt: string): StoryItem[] {
  const what = describeAction(action.type, action.params ?? {});
  const items: StoryItem[] = [];
  const decidedByUser = action.policy_reason === "Approved by user" || action.policy_reason === "Rejected by user";
  const held = action.asked || decidedByUser || action.status === "awaiting_approval";

  items.push({
    key: `${action.id}:plan`,
    at: decidedAt,
    title: held ? `Held for approval: ${what}` : action.status === "skipped" ? `Skipped: ${what}` : `Planned: ${what}`,
    // Why it had to ask is kept on record (ask_reason) after a person decides. Only actions decided before that was recorded fall back to the general line.
    detail: held ? (action.ask_reason ?? (decidedByUser ? "It needed a person's approval before it could run." : action.policy_reason)) : action.policy_reason,
    tone: held ? "warn" : "neutral",
    icon: held ? "clock" : action.status === "skipped" ? "close" : "list",
  });

  for (const event of events) {
    const text = EVENT_TEXT[event.kind];
    const who = event.actor ?? "You";
    const edited = Array.isArray(event.detail.edited) && event.detail.edited.length > 0 ? `Edited before approving: ${(event.detail.edited as string[]).join(" and ")}.` : undefined;
    items.push({
      key: `event:${event.id}`, at: event.created_at, title: text ? text.title(who, what) : `${event.kind}: ${what}`,
      detail: edited, tone: text?.tone ?? "neutral", icon: text?.icon ?? "dot",
    });
  }

  // Decisions made before this log existed, or through the single-item route, left no event. The job tells when.
  const has = (kind: string) => events.some((event) => event.kind === kind);
  const execJob = jobs.find((job) => job.purpose === "action");
  if (action.policy_reason === "Approved by user" && !has("approved")) {
    items.push({ key: `${action.id}:approved`, at: execJob?.created_at ?? null, title: `Approved by you: ${what}`, tone: "good", icon: "check" });
  }
  if (action.policy_reason === "Rejected by user" && !has("rejected")) {
    items.push({ key: `${action.id}:rejected`, at: null, title: `Rejected by you: ${what}`, detail: "It did not run.", tone: "neutral", icon: "close" });
  }
  const undoJob = jobs.find((job) => job.purpose === "undo");
  if (undoJob && !has("undo_requested")) {
    items.push({ key: `${action.id}:undo-asked`, at: undoJob.created_at, title: `Undo requested: ${what}`, tone: "info", icon: "undo" });
  }

  if (action.applied_at) items.push({ key: `${action.id}:done`, at: action.applied_at, title: `Done: ${what}`, detail: resultText(action), tone: "good", icon: "check-circle" });
  if (action.status === "failed") items.push({ key: `${action.id}:failed`, at: null, title: `Failed: ${what}`, detail: action.error ?? undefined, tone: "bad", icon: "x-circle" });
  if (action.status === "unknown") {
    items.push({ key: `${action.id}:unknown`, at: null, title: `Unconfirmed: ${what}`, detail: action.error ?? "It may or may not have been sent.", tone: "bad", icon: "alert" });
  }
  if (action.status === "pending" || action.status === "executing") {
    items.push({ key: `${action.id}:running`, at: null, title: `${action.status === "pending" ? "Queued" : "Running"}: ${what}`, detail: action.error ? `Last try failed: ${action.error}. It will be tried again.` : undefined, tone: "neutral", icon: "clock" });
  }
  if (action.undone_at) items.push({ key: `${action.id}:undone`, at: action.undone_at, title: `Undone: ${what}`, detail: "The email is back to how it was for this action.", tone: "neutral", icon: "undo" });
  if (undoJob?.status === "dead") {
    items.push({ key: `${action.id}:undo-dead`, at: undoJob.finished_at, title: `Undo failed: ${what}`, detail: undoJob.last_error ?? undefined, tone: "bad", icon: "x-circle" });
  }
  return items;
}

/** The story of one email, oldest first. Items without a recorded time keep their logical place. */
export function buildStory(detail: DecisionDetail): StoryItem[] {
  const { decision, actions, events, jobs } = detail;
  const messageJob = jobs.find((job) => job.purpose === "message");
  const received: StoryItem = {
    key: "received", at: detail.received_at ?? messageJob?.created_at ?? decision.created_at,
    title: "Email received", detail: `“${decision.subject || "(no subject)"}” from ${decision.from_email}`, tone: "neutral", icon: "mail",
  };
  const items = [received, matchItem(decision)];
  for (const action of actions) {
    const mine = actionItems(action, events.filter((event) => event.action_id === action.id), jobs.filter((job) => job.action_id === action.id), decision.created_at);
    items.push(...mine);
  }
  // Order by time where known; an item without a time sorts right after the item before it.
  let last = 0;
  const keyed = items.map((item, index) => {
    if (item.at) last = Math.max(Date.parse(item.at), 0);
    return { item, time: item.at ? Date.parse(item.at) : last, index };
  });
  keyed.sort((a, b) => a.time - b.time || a.index - b.index);
  return keyed.map((entry) => entry.item);
}
