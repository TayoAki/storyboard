import type { Queryable } from "../db";

/**
 * THE LIST. Everything the admin area may read, and nothing else: no subjects,
 * message text, drafts, rule or label names, other people's addresses, tokens
 * or keys. Anything not here does not exist for `adminQuery`.
 *
 * Adding a column? Ask first whether text from an email, or typed by a
 * customer, can ever end up in it. If it can, add a derived column whose SQL
 * answers a fixed word, a number or a date, as `error_class` does.
 * apps/web/test/admin-metadata.test.ts plants marked text in every column of
 * the real schema and fails when a new one shows up in an answer.
 */
type Column = string | { as: string; sql: string };
const errorClass: Column = { as: "error_class", sql: "admin_error_class(error)" };
/** Tables with one AI call or run per row. */
const MODEL_ROW: Column[] = ["mail_account_id", "created_at", "model", "tokens_in", "tokens_out", errorClass];

export const ADMIN_COLUMNS = {
  // People and mailboxes: the customer's own name and address, never a correspondent's.
  users: ["id", "email", "name", "created_at"],
  mail_accounts: ["id", "user_id", "provider", "email", "status", "created_at"],
  mailbox_members: ["user_id", "mailbox_id", "role", "is_default", "created_at"],
  sessions: ["user_id", "method", "created_at", "last_used_at", "expires_at"],
  user_identities: ["user_id", "provider", "created_at"],
  account_settings: ["mail_account_id", "timezone", "daily_token_budget"],
  mailbox_watch: ["mail_account_id", "enabled", "checked_at", "failing_since"],
  mailbox_connect_attempts: ["user_id", "provider", "status", "created_at", errorClass],
  // Rules as counts: kind and trust level, never a name, condition or text.
  rules: ["id", "mail_account_id", "enabled", "kind", "trust_level"],
  // Work.
  jobs: [
    "id", "type", "status", "attempts", "max_attempts", "run_at", "locked_at", "created_at", "finished_at", "started_at", "held_run_at", "mailbox_id",
    { as: "error_class", sql: "admin_error_class(last_error)" }, { as: "retry_state", sql: "case when status = 'dead' then admin_retry_state(type, payload) end" },
  ],
  decisions: ["id", "mail_account_id", "status", "source", "created_at", "model", "tokens_in", "tokens_out"],
  actions_log: ["id", "decision_id", "type", "tier", "status", "applied_at", errorClass],
  mailbox_batches: ["id", "mail_account_id", "kind", "status", "created_at", "finished_at", errorClass],
  notify_messages: ["channel_id", "mail_account_id", "status", "created_at", errorClass],
  notify_channels: ["id", "mail_account_id", "kind", "status"],
  // AI use. The same tables as MODEL_USE in ../settings.ts; admin.test.ts compares the two.
  rule_drafts: MODEL_ROW,
  reply_followups: MODEL_ROW,
  drafting_playground_runs: MODEL_ROW,
  style_learning_runs: MODEL_ROW,
  category_runs: MODEL_ROW,
  project_runs: MODEL_ROW,
  companion_turns: MODEL_ROW,
  browser_steps: MODEL_ROW,
  assistant_messages: ["thread_id", "created_at", "model", "tokens_in", "tokens_out", errorClass],
  assistant_threads: ["id", "mail_account_id"],
  mail_translations: ["mail_account_id", "created_at", "model", "tokens_in", "tokens_out"],
  tool_calls: ["mail_account_id", "created_at", "model", "tokens_in", "tokens_out"],
  drive_checks: ["mail_account_id", "created_at", "model", "tokens_in", "tokens_out"],
  task_checks: ["mail_account_id", "created_at", "model", "tokens_in", "tokens_out"],
  meeting_briefs: ["mail_account_id", "created_at", "model", "tokens_in", "tokens_out"],
  notetaker_visits: ["mail_account_id", "starts_at", "seconds"],
  meeting_recordings: ["mail_account_id", "created_at", "ended_at", "model", "tokens_in", "tokens_out"],
  lab_results: ["run_id", "model", "tokens_in", "tokens_out", errorClass],
  lab_runs: ["id", "mail_account_id", "created_at"],
  eval_case_results: ["run_id", "created_at", "tokens_in", "tokens_out", errorClass],
  eval_runs: ["id", "mail_account_id", "model"],
  // The service's own records.
  schema_migrations: ["name", "applied_at"],
  help_votes: ["article", "day", "answer", "votes"],
  admin_log: ["id", "at", "operator_id", "operator_email", "action", "target_kind", "target_id", "mailbox_id", "reason", "detail"],
  admin_workers: ["id", "started_at", "seen_at", "stopped_at", "node_version", "settings", "migrations"],
  admin_flags: ["key", "enabled", "rollout", "updated_by", "updated_at"],
  app_catalog: ["slug", "name", "description", "categories", "way", "scheme"], // Composio's public list of apps, the same for everybody
  admin_flag_targets: ["flag_key", "mail_account_id", "is_on"],
  admin_announcements: ["id", "title", "body", "tone", "starts_at", "ends_at", "created_by", "created_at", "updated_at"],
  admin_incidents: ["id", "title", "severity", "status", "started_at", "resolved_at", "created_by", "created_at"],
  admin_incident_notes: ["id", "incident_id", "body", "status", "by_email", "at"],
  admin_model_prices: ["model", "input_per_million", "output_per_million", "updated_at"],
  admin_mailbox_pauses: ["mailbox_id", "message", "paused_by", "paused_at"],
  // PostgreSQL's own figures.
  pg_stat_user_tables: ["relid", "relname", "n_live_tup", "n_dead_tup", "last_autovacuum", "last_vacuum"],
  pg_stat_activity: ["datname", "state", "xact_start"],
} as const satisfies Record<string, readonly Column[]>;

const ctes = Object.fromEntries(
  Object.entries(ADMIN_COLUMNS as Record<string, readonly Column[]>).map(([table, columns]) => {
    const schema = table.startsWith("pg_") ? "pg_catalog" : "public";
    const list = columns.map((column) => (typeof column === "string" ? column : `${column.sql} as ${column.as}`)).join(", ");
    return [table, `${table} as not materialized (select ${list} from ${schema}.${table})`];
  }),
);

/** The query with every table it names replaced by its listed columns. Throws for a table that is not on the list, and for ways of writing SQL that would get round it. */
export function restrict(sql: string): string {
  const text = sql.replace(/'[^']*'/g, "''");
  if (/["`;]|--|\/\*|\$\$|\bwith\b/i.test(text) || /\b(public|pg_catalog|information_schema)\s*\./i.test(text)) throw new Error("adminQuery: name plain tables, without quotes, schemas or a WITH of its own");
  if (!/^\s*select\b/i.test(text) || /\b(insert|update|delete|truncate|alter|drop|create|grant|copy)\b/i.test(text)) throw new Error("adminQuery only reads");
  if (/\b(query_to_xml|table_to_xml|database_to_xml|dblink|pg_read_\w+|lo_\w+)\b/i.test(text)) throw new Error("adminQuery: that function is not allowed");
  const tables = new Set<string>();
  for (const match of text.matchAll(/\b(?:from|join)\s+(?:lateral\s+)?([a-z_][a-z0-9_]*)?(\s*\(|\.)?/gi)) {
    if (!match[1] || match[2]) continue; // a subquery, a function such as generate_series(...), or extract(... from x.y)
    if (!(match[1] in ctes)) throw new Error(`adminQuery: "${match[1]}" is not on the list in columns.ts`);
    tables.add(match[1]);
  }
  // "from a, b" would hide b from the check above.
  if (/\bfrom\s+[a-z_]\w*(\s+(as\s+)?(?!where|join|left|inner|cross|group|order|limit)[a-z_]\w*)?\s*,/i.test(text)) throw new Error("adminQuery: join tables with JOIN, not a comma");
  return tables.size ? `with ${[...tables].map((table) => ctes[table]).join(", ")} ${sql}` : sql;
}

/** The only way the admin area reads. Write SQL as usual; it sees the listed columns and no others. */
export const adminQuery = <T extends Record<string, any> = any>(db: Queryable, sql: string, params?: unknown[]): Promise<T[]> => db.query<T>(restrict(sql), params);
