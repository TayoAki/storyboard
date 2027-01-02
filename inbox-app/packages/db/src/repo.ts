import { EACH_ON_ITS_OWN } from "@app/core";
import type { Rule, SenderPattern } from "@app/core";
import type { SandboxMessage, SandboxPatch, SandboxStore } from "@app/mail";
import type { Queryable } from "./db";

export type MailAccount = { id: string; user_id: string; provider: string; email: string; external_id: string | null; status: string };

export async function getAccount(db: Queryable, id: string): Promise<MailAccount | null> {
  return (await db.query<MailAccount>("select * from mail_accounts where id = $1", [id]))[0] ?? null;
}

export function rowToRule(row: any): Rule {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    kind: row.kind,
    instructions: row.instructions,
    conditions: row.conditions ?? {},
    matchMode: row.match_mode,
    trustLevel: row.trust_level,
    actions: row.actions ?? [],
    leadSource: row.lead_source,
    position: row.position,
    continueMatching: row.continue_matching ?? false,
    // A version from before these existed worked as the defaults say.
    threadScope: row.thread_scope ?? EACH_ON_ITS_OWN.threadScope,
    keepConversation: row.keep_conversation ?? EACH_ON_ITS_OWN.keepConversation,
    answerEveryTime: row.answer_every_time ?? EACH_ON_ITS_OWN.answerEveryTime,
  };
}

/** thread_scope, keep_conversation and answer_every_time. What a caller leaves out judges each email on its own. */
export const conversationColumns = (rule: Pick<Rule, "threadScope" | "keepConversation" | "answerEveryTime">) => [
  rule.threadScope ?? EACH_ON_ITS_OWN.threadScope, rule.keepConversation ?? EACH_ON_ITS_OWN.keepConversation, rule.answerEveryTime ?? EACH_ON_ITS_OWN.answerEveryTime,
];

export async function listRules(db: Queryable, accountId: string): Promise<Rule[]> {
  return (await db.query("select * from rules where mail_account_id = $1 order by position, created_at", [accountId])).map(rowToRule);
}

export async function listPatterns(db: Queryable, accountId: string): Promise<SenderPattern[]> {
  const rows = await db.query("select rule_id, field, value, exclude from sender_patterns where mail_account_id = $1", [accountId]);
  return rows.map((row) => ({ ruleId: row.rule_id, field: row.field, value: row.value, exclude: row.exclude }));
}

export async function upsertRule(db: Queryable, accountId: string, rule: Omit<Rule, "position"> & { position?: number }): Promise<void> {
  await db.query(
    `insert into rules (id, mail_account_id, name, enabled, kind, instructions, conditions, match_mode, trust_level, actions, lead_source, position, continue_matching, thread_scope, keep_conversation, answer_every_time)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, coalesce($12, (select coalesce(max(position), -1) + 1 from rules where mail_account_id = $2)), $13, $14, $15, $16)
     on conflict (id) do update set name = excluded.name, enabled = excluded.enabled, kind = excluded.kind,
       instructions = excluded.instructions, conditions = excluded.conditions, match_mode = excluded.match_mode,
       trust_level = excluded.trust_level, actions = excluded.actions, lead_source = excluded.lead_source, continue_matching = excluded.continue_matching,
       thread_scope = excluded.thread_scope, keep_conversation = excluded.keep_conversation, answer_every_time = excluded.answer_every_time`,
    [
      rule.id, accountId, rule.name, rule.enabled, rule.kind, rule.instructions ?? null, JSON.stringify(rule.conditions),
      rule.matchMode, rule.trustLevel, JSON.stringify(rule.actions), rule.leadSource ? JSON.stringify(rule.leadSource) : null,
      rule.position ?? null, rule.continueMatching ?? false, ...conversationColumns(rule),
    ],
  );
}

export const toSandbox = (row: any): SandboxMessage => ({
  id: row.id, threadId: row.thread_id, kind: row.kind, fromName: row.from_name, fromEmail: row.from_email,
  toEmail: row.to_email, subject: row.subject, body: row.body, labels: row.labels, archived: row.archived,
  isRead: row.is_read, starred: row.starred, authPass: row.auth_pass, createdAt: row.created_at,
  toEmails: row.to_emails ?? [row.to_email], cc: row.cc ?? [], headers: row.headers ?? {}, inReplyTo: row.in_reply_to ?? null, spam: row.spam ?? false, trashed: row.trashed ?? false,
});

/** Sandbox columns a patch may change, by SandboxMessage field. */
const PATCH_COLUMN: Record<keyof SandboxPatch, string> = {
  labels: "labels", archived: "archived", isRead: "is_read", starred: "starred", kind: "kind", toEmail: "to_email",
  toEmails: "to_emails", cc: "cc", subject: "subject", body: "body", createdAt: "created_at", spam: "spam", trashed: "trashed", fromName: "from_name", fromEmail: "from_email",
};

/** Postgres-backed storage for the development mailbox. Every query is limited to the one account. */
export function createSandboxStore(db: Queryable, accountId: string): SandboxStore {
  return {
    async get(id) {
      const row = (await db.query("select * from sandbox_messages where id = $1 and mail_account_id = $2", [id, accountId]))[0];
      return row ? toSandbox(row) : null;
    },
    async insert(m) {
      await db.query(
        `insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_name, from_email, to_email, subject, body, labels, archived, is_read, starred, auth_pass, created_at,
           to_emails, cc, headers, in_reply_to)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [
          m.id, accountId, m.threadId, m.kind, m.fromName, m.fromEmail, m.toEmail, m.subject, m.body, m.labels, m.archived, m.isRead, m.starred, m.authPass, m.createdAt,
          m.toEmails ?? null, m.cc ?? [], JSON.stringify(m.headers ?? {}), m.inReplyTo ?? null,
        ],
      );
    },
    async update(id, patch) {
      const fields = (Object.keys(patch) as (keyof SandboxPatch)[]).filter((field) => patch[field] !== undefined && PATCH_COLUMN[field]);
      if (fields.length === 0) return;
      const sets = fields.map((field, index) => `${PATCH_COLUMN[field]} = $${index + 3}`);
      await db.query(`update sandbox_messages set ${sets.join(", ")} where id = $1 and mail_account_id = $2`, [id, accountId, ...fields.map((field) => patch[field])]);
    },
    async remove(id) {
      await db.query("delete from sandbox_messages where id = $1 and mail_account_id = $2", [id, accountId]);
    },
    async listRecentInbound(limit) {
      const rows = await db.query<{ id: string }>(
        "select id from sandbox_messages where mail_account_id = $1 and kind = 'inbound' and not trashed order by created_at desc, id limit $2",
        [accountId, Math.max(0, Math.floor(limit))],
      );
      return rows.map((row) => row.id);
    },
    async listAll() {
      return (await db.query("select * from sandbox_messages where mail_account_id = $1", [accountId])).map(toSandbox);
    },
    async listThread(threadId) {
      return (await db.query("select * from sandbox_messages where mail_account_id = $1 and thread_id = $2", [accountId, threadId])).map(toSandbox);
    },
  };
}

export async function listSandbox(db: Queryable, accountId: string): Promise<SandboxMessage[]> {
  return (await db.query("select * from sandbox_messages where mail_account_id = $1 order by created_at desc limit 100", [accountId])).map(toSandbox);
}
