// Builds the timeline of one email from what is on record. Plain data in, plain data out.
import type { DecisionDetail, DetailAction, DetailEvent, DetailJob, DetailMatch } from "@app/db";
import { describePlan } from "@/components/scheduled/text";
import { describeAction, matchedBy, showParts } from "@/lib/labels";
import { heldBackSentence, type FilledField } from "@app/core";

export type StoryTone = "neutral" | "good" | "warn" | "bad" | "info";
export type StoryItem = { key: string; at: string | null; title: string; detail?: string; tone: StoryTone; icon: string; /** The time an action was moved from, and to: shown in the reader's own time zone. */ times?: { from: string; to?: string } };

const EVENT_TEXT: Record<string, { title: (who: string, what: string) => string; tone: StoryTone; icon: string }> = {
  approved: { title: (who, what) => `${who} approved: ${what}`, tone: "good", icon: "check" },
  rejected: { title: (who, what) => `${who} rejected: ${what}`, tone: "neutral", icon: "close" },
  undo_requested: { title: (who, what) => `${who} asked to undo: ${what}`, tone: "info", icon: "undo" },
  approval_withdrawn: { title: (_who, what) => `Back in the review queue, because the person who approved it no longer works in this mailbox: ${what}`, tone: "warn", icon: "undo" },
  retry_requested: { title: (who, what) => `${who} asked to try again: ${what}`, tone: "info", icon: "refresh" },
  confirmed_sent: { title: (who, what) => `${who} checked and confirmed it was sent: ${what}`, tone: "good", icon: "check-circle" },
  schedule_cancelled: { title: (who, what) => `${who} cancelled: ${what}`, tone: "neutral", icon: "close" },
  rescheduled: { title: (who, what) => `${who} changed the time: ${what}`, tone: "info", icon: "clock" },
  run_now_requested: { title: (who, what) => `${who} asked to run it now: ${what}`, tone: "info", icon: "zap" },
  resend_requested: { title: (who, what) => `${who} checked, found it was not sent, and asked to send it: ${what}`, tone: "warn", icon: "send" },
};

/** One recorded change in words. */
export function eventText(event: DetailEvent, what: string): Pick<StoryItem, "title" | "tone" | "icon" | "times"> {
  const text = EVENT_TEXT[event.kind];
  const { from, to } = event.detail as { from?: unknown; to?: unknown };
  return {
    title: text ? text.title(event.actor ?? "You", what) : `${event.kind}: ${what}`, tone: text?.tone ?? "neutral", icon: text?.icon ?? "dot",
    ...(event.kind === "rescheduled" && typeof from === "string" ? { times: { from, ...(typeof to === "string" ? { to } : {}) } } : {}),
  };
}

const matchTitle = (match: DetailMatch) =>
  match.source === "model" ? `The AI chose the rule “${match.rule_name}”${match.confidence != null ? `, ${Math.round(match.confidence * 100)}% sure` : ""}` : match.source === "thread" ? `The rule “${match.rule_name}” kept the conversation` : `Matched the rule “${match.rule_name}” by ${matchedBy(match)}`;

/** One item for each rule that matched, in rule order. */
function matchItems(d: DecisionDetail["decision"], matches: DetailMatch[]): StoryItem[] {
  if (matches.length < 2) return [matchItem(d, matches[0])];
  return matches.map((match, index) => ({
    key: `match:${index}`, at: d.created_at, title: `${matchTitle(match)}${match.rule_id ? "" : " (this rule has since been deleted)"}`,
    detail: match.source === "model" ? `The model's reason: ${match.reason}` : match.source === "static" ? undefined : match.source === "thread" ? threadDetail(match) : match.reason, tone: "info", icon: match.source === "model" ? "zap" : "filter",
  }));
}

const threadDetail = (match: DetailMatch) => `Decided by ${matchedBy(match)}. ${match.reason}`;

function matchItem(d: DecisionDetail["decision"], match?: DetailMatch): StoryItem {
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
  if (d.source === "thread" && match) return { ...base, title: `The rule “${d.rule_name}” kept the conversation${gone}`, detail: `${threadDetail(match)}. The AI was not asked which rule applies.`.replace("..", "."), tone: "info", icon: "reply" };
  const how = d.source ? matchedBy({ source: d.source }) : "a rule";
  return { ...base, title: `Matched the rule “${d.rule_name}” by ${how}${gone}`, detail: `${d.reason}. ${d.model ? "The AI was not asked which rule applies." : "No AI was involved."}`.replace("..", "."), tone: "info", icon: "filter" };
}

/** What the AI wrote into the action, or why it could not. */
function filledText(filled: FilledField[] | null): string | undefined {
  if (!filled?.length) return undefined;
  return filled.map((field) => (field.result === null ? `The AI was to write “${showParts(field.template)}”` : `The AI wrote ${field.parts.map((part) => `“${part.value}” for “${part.instruction}”`).join(" and ")}${field.newName ? ", a new name in your mailbox" : ""}`)).join(". ");
}

function resultText(action: DetailAction): string | undefined {
  const result = action.result ?? {};
  if (result.confirmedByUser) return action.type === "call_tool" ? "Recorded as done after you checked with the other service." : "Recorded as sent after you checked your Sent folder.";
  if (action.type === "add_to_digest") {
    const digests = Array.isArray(result.digests) ? (result.digests as string[]) : [];
    if (digests.length === 0) return "No digest that is on takes emails from this rule, so the email stayed in the inbox. It is waiting on the Digest screen.";
    return `It will be listed in ${digests.map((name) => `“${name}”`).join(" and ")}${result.leftInbox ? ", and was taken out of the inbox" : ""}.`;
  }
  if (action.type === "call_tool") return "The tool answered. What it said is under Connected tools, Calls. It cannot be undone from here.";
  if (action.tier >= 2) return "Sent. An email cannot be undone.";
  if (action.type === "draft_reply") return "The draft is in your Drafts folder. Nothing was sent.";
  return undefined;
}

function actionItems(action: DetailAction, events: DetailEvent[], jobs: DetailJob[], decidedAt: string, severalRules: boolean): StoryItem[] {
  const what = describeAction(action.type, action.params ?? {});
  const asker = severalRules && action.rule_name ? ` (asked for by “${action.rule_name}”)` : "";
  const later = action.delay_minutes > 0 && action.status !== "skipped" ? `${describePlan(action.delay_minutes, action.cancel_if)}${action.asked ? ", counted from the approval" : ""}.` : "";
  const items: StoryItem[] = [];
  const decidedByUser = action.policy_reason === "Approved by user" || action.policy_reason === "Rejected by user";
  const held = action.asked || decidedByUser || action.status === "awaiting_approval";

  items.push({
    key: `${action.id}:plan`,
    at: decidedAt,
    title: `${held ? "Held for approval" : action.status === "skipped" ? "Skipped" : later ? "Scheduled" : "Planned"}: ${what}${asker}`,
    // Why it had to ask is kept on record (ask_reason) after a person decides. Only actions decided before that was recorded fall back to the general line.
    detail: [held ? (action.ask_reason ?? (decidedByUser ? "It needed a person's approval before it could run." : action.policy_reason)) : action.status === "cancelled" ? "" : action.policy_reason, filledText(action.filled), later].filter(Boolean).join(". "),
    tone: held ? "warn" : "neutral",
    icon: held || later ? "clock" : action.status === "skipped" ? "close" : "list",
  });

  for (const event of events) {
    const edited = Array.isArray(event.detail.edited) && event.detail.edited.length > 0 ? `Edited before approving: ${(event.detail.edited as string[]).join(" and ")}.` : undefined;
    items.push({
      key: `event:${event.id}`, at: event.created_at, detail: edited, ...eventText(event, what),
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

  if (action.status === "scheduled") items.push({ key: `${action.id}:waiting`, at: action.run_at, title: `Will run: ${what}`, tone: "neutral", icon: "clock" });
  // Cancelled by what happened in the mailbox. That is checked at the moment the action is due.
  if (action.status === "cancelled" && !has("schedule_cancelled")) items.push({ key: `${action.id}:cancelled`, at: action.run_at, title: `Did not run: ${what}`, detail: action.policy_reason, tone: "neutral", icon: "close" });
  if (action.applied_at) items.push({ key: `${action.id}:done`, at: action.applied_at, title: `Done: ${what}`, detail: resultText(action), tone: "good", icon: "check-circle" });
  if (action.status === "failed") items.push({ key: `${action.id}:failed`, at: null, title: `Failed: ${what}`, detail: action.error ?? undefined, tone: "bad", icon: "x-circle" });
  if (action.status === "unknown") {
    items.push({ key: `${action.id}:unknown`, at: null, title: `Unconfirmed: ${what}`, detail: action.error ?? (action.type === "call_tool" ? "The tool may or may not have run." : "It may or may not have been sent."), tone: "bad", icon: "alert" });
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
  const { decision, matches, actions, events, jobs } = detail;
  const messageJob = jobs.find((job) => job.purpose === "message");
  const received: StoryItem = {
    key: "received", at: detail.received_at ?? messageJob?.created_at ?? decision.created_at,
    title: "Email received", detail: `“${decision.subject || "(no subject)"}” from ${decision.from_email}`, tone: "neutral", icon: "mail",
  };
  const items = [received, ...matchItems(decision, matches)];
  // For "no rule matched" the reason already says it.
  if (matches.length > 0 && detail.held_back.length > 0) items.push({ key: "held-back", at: decision.created_at, title: "Left out because of the conversation", detail: heldBackSentence(detail.held_back), tone: "neutral", icon: "reply" });
  for (const action of actions) {
    const mine = actionItems(action, events.filter((event) => event.action_id === action.id), jobs.filter((job) => job.action_id === action.id), decision.created_at, matches.length > 1);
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
