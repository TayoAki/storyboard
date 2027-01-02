import { getDb, type Queryable } from "@app/db";
import { countSuggestedItems } from "@app/db";
import { countToolProblems } from "@app/db";
import { countSequencesWaiting } from "@app/db";
import { countPlanProblems } from "@app/db";
import { countMyMentions } from "./team";

/**
 * The numbers shown beside screens in the sidebar, the phone menu and the
 * command palette. The layout calls navBadges() once per request.
 *
 * To add a counter: append one line to COUNTERS (a key, how it reads aloud, a
 * tone, and a query that returns one row with an integer column `n` for the
 * account in $1), then put `badge: "<key>"` on the screen's line in lib/nav.ts.
 */
export type BadgeTone = "warn" | "bad" | "info";
export type Counter = { label: string; tone: BadgeTone; count: (db: Queryable, accountId: string) => Promise<number> };

/** Runs a query that returns a single integer column named `n`. */
const sql = (text: string) => async (db: Queryable, accountId: string) => Number((await db.query<{ n: number }>(text, [accountId]))[0]?.n ?? 0);

const OWNED_ACTION = "from actions_log a join decisions d on d.id = a.decision_id where d.mail_account_id = $1";
const OWNED_JOB = `(j.payload->>'accountId' = $1 or exists (select 1 from actions_log oa join decisions od on od.id = oa.decision_id where oa.id = j.payload->>'actionId' and od.mail_account_id = $1))`;

// One line per counter.
export const COUNTERS = {
  review: { label: "waiting for your approval", tone: "warn", count: sql(`select count(*)::int as n ${OWNED_ACTION} and a.status = 'awaiting_approval'`) },
  failures: { label: "failed", tone: "bad", count: sql(`select (select count(*) ${OWNED_ACTION} and a.status in ('failed', 'unknown'))::int + (select count(*) from jobs j where j.status = 'dead' and ${OWNED_JOB})::int as n`) },
  replies: { label: "waiting for your reply", tone: "info", count: sql("select count(*)::int as n from reply_threads where mail_account_id = $1 and state = 'needs_reply' and (snoozed_until is null or snoozed_until <= now())") },
  mail: { label: "unread conversations in your inbox", tone: "info", count: sql("select count(distinct thread_id)::int as n from sandbox_messages where mail_account_id = $1 and kind = 'inbound' and not is_read and not archived and not spam and not trashed") },
  outbox: { label: "sent emails to check", tone: "warn", count: sql("select count(*)::int as n from mailbox_batches b left join compose_sends s on s.send_id = b.id where b.mail_account_id = $1 and b.kind = 'send_draft' and b.status = 'unknown' and s.resolution is null") },
  cleanup: { label: "scheduled cleanups on hold", tone: "warn", count: sql("select count(*)::int as n from cleanup_presets where mail_account_id = $1 and paused_at is not null") },
  channels: { label: "channels paused after failures", tone: "bad", count: sql("select count(*)::int as n from notify_channels where mail_account_id = $1 and status = 'paused' and paused_by = 'failures'") },
  scheduled: { label: "actions waiting to run", tone: "info", count: sql(`select count(*)::int as n ${OWNED_ACTION} and a.status = 'scheduled'`) },
  categorySuggestions: { label: "category suggestions", tone: "info", count: sql("select count(*)::int as n from sender_category_suggestions where mail_account_id = $1 and status = 'open'") },
  tools: { label: "connected tools or webhooks that need a look", tone: "bad", count: countToolProblems },
  learning: { label: "learning suggestions", tone: "info", count: countSuggestedItems },
  sequences: { label: "sequence drafts or questions for you", tone: "warn", count: countSequencesWaiting },
  bookings: { label: "new bookings", tone: "info", count: sql("select count(*)::int as n from bookings where mail_account_id = $1 and status = 'confirmed' and seen_at is null and ends_at > now()") },
  mentions: { label: "comments that mention you", tone: "info", count: countMyMentions },
  tasks: { label: "tasks due today or overdue", tone: "info", count: sql("select count(*)::int as n from tasks t where t.mail_account_id = $1 and t.status <> 'done' and t.due_day <= to_char(now() at time zone coalesce((select s.timezone from account_settings s where s.mail_account_id = $1), 'UTC'), 'YYYY-MM-DD')") },
  projects: { label: "conversations to put in a project", tone: "info", count: sql("select count(*)::int as n from project_threads t join task_projects p on p.id = t.project_id where t.mail_account_id = $1 and t.state = 'asking' and p.archived_at is null") },
  attachments: { label: "attachments to put in a folder", tone: "info", count: sql("select count(*)::int as n from drive_files where mail_account_id = $1 and state = 'asking'") },
  billing: { label: "plan limits or payments that need a look", tone: "warn", count: countPlanProblems },
  meetingActions: { label: "of your action items due", tone: "warn", count: sql("select count(*)::int as n from meeting_actions a join meetings m on m.id = a.meeting_id left join account_settings s on s.mail_account_id = m.mail_account_id where m.mail_account_id = $1 and a.done_at is null and a.owner_email is null and a.owner_name = '' and a.due_on <= (now() at time zone coalesce(s.timezone, 'UTC'))::date") },
} satisfies Record<string, Counter>;

export type BadgeKey = keyof typeof COUNTERS;
export type NavBadge = { count: number; label: string; tone: BadgeTone };
/** Only counters that worked are present; a zero is present with count 0. */
export type NavBadges = Partial<Record<BadgeKey, NavBadge>>;

/**
 * Every counter for one account. Counters run side by side and each stands
 * alone: one that throws is logged and left out, and the page still renders.
 */
export async function navBadges(accountId: string, db: Queryable = getDb(), counters: Record<string, Counter> = COUNTERS): Promise<NavBadges> {
  const keys = Object.keys(counters);
  const settled = await Promise.allSettled(keys.map((key) => counters[key]!.count(db, accountId)));
  const badges: Record<string, NavBadge> = {};
  settled.forEach((result, index) => {
    const key = keys[index]!;
    const counter = counters[key]!;
    if (result.status === "fulfilled" && Number.isFinite(result.value)) badges[key] = { count: Math.max(0, Math.trunc(result.value)), label: counter.label, tone: counter.tone };
    else if (result.status === "rejected") console.error(`nav badge "${key}" failed`, result.reason);
  });
  return badges as NavBadges;
}
