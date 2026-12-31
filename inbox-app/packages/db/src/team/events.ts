import { currentActor } from "../actor";
import type { Queryable } from "../db";

/** The team's own log. It says who did what to whom, and never holds the text of a comment or an email. */

export const TEAM_EVENT_GROUPS = {
  people: ["invited", "invitation_revoked", "joined", "role_changed", "removed", "left", "ownership_moved", "work_stopped", "handed_over"],
  conversations: ["assigned", "unassigned", "status_changed", "commented", "comment_edited", "comment_deleted"],
  approvals: ["approved", "approved_first", "rejected"],
  settings: ["settings_changed", "rule_locked", "rule_unlocked", "approval_rule_added", "approval_rule_changed", "approval_rule_removed"],
} as const;
export type TeamEventGroup = keyof typeof TEAM_EVENT_GROUPS;
export type TeamEventKind = (typeof TEAM_EVENT_GROUPS)[TeamEventGroup][number];

export type TeamEvent = {
  id: string; kind: string; at: string;
  actorId: string | null; actorName: string | null; subjectId: string | null; subjectName: string | null;
  threadId: string | null; detail: Record<string, any>;
};

/** Write one line. The person is the one the request is for, unless given. */
export async function recordTeamEvent(
  db: Queryable,
  event: { accountId: string; kind: TeamEventKind; subjectId?: string | null; threadId?: string | null; detail?: Record<string, unknown>; actor?: { userId: string; name: string } | null },
): Promise<void> {
  const actor = event.actor === undefined ? currentActor() : event.actor;
  await db.query(
    `insert into team_events (mail_account_id, actor_id, actor_name, kind, subject_id, subject_name, thread_id, detail)
     values ($1, $2, $3, $4, $5, (select coalesce(nullif(trim(name), ''), email) from users where id = $5), $6, $7)`,
    [event.accountId, actor?.userId ?? null, actor?.name ?? null, event.kind, event.subjectId ?? null, event.threadId ?? null, JSON.stringify(event.detail ?? {})],
  );
}

const toEvent = (row: any): TeamEvent => ({
  id: String(row.id), kind: row.kind, at: new Date(row.at).toISOString(), actorId: row.actor_id, actorName: row.actor_name,
  subjectId: row.subject_id, subjectName: row.subject_name, threadId: row.thread_id, detail: row.detail ?? {},
});

/** Newest first. `before` is the id of the last event of the page before. */
export async function listTeamEvents(
  db: Queryable, accountId: string,
  options: { group?: TeamEventGroup; personId?: string; threadId?: string; before?: string | null; limit?: number } = {},
): Promise<{ events: TeamEvent[]; next: string | null }> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));
  const before = options.before && /^\d{1,18}$/.test(options.before) ? options.before : null;
  const rows = await db.query(
    `select * from team_events where mail_account_id = $1 and ($2::text[] is null or kind = any($2)) and ($3::text is null or actor_id = $3 or subject_id = $3)
       and ($4::text is null or thread_id = $4) and ($5::bigint is null or id < $5) order by id desc limit $6`,
    [accountId, options.group ? [...TEAM_EVENT_GROUPS[options.group]] : null, options.personId ?? null, options.threadId ?? null, before, limit + 1],
  );
  const events = rows.slice(0, limit).map(toEvent);
  return { events, next: rows.length > limit ? events.at(-1)!.id : null };
}
