import { isOperator } from "@app/core";
import type { SessionView } from "../auth";
import type { Db, Queryable } from "../db";
import { adminQuery } from "./columns";

/** Someone who runs the service, checked for this request. Only `operatorFor` makes one. */
export type Operator = { id: string; email: string };

/**
 * The operator behind a session, or null. Asks the environment and the
 * database again every time: taking an address off ADMIN_EMAILS works at once
 * after a restart, and a revoked session is not a session.
 */
export async function operatorFor(db: Queryable, session: SessionView | null | undefined, env: Record<string, string | undefined> = process.env): Promise<Operator | null> {
  if (!session || !env.ADMIN_EMAILS) return null;
  const [identity] = await db.query<{ email: string }>("select email from user_identities where user_id = $1 and provider = $2", [session.user.id, session.method]);
  const proof = { method: session.method, email: session.user.email, verifiedEmail: identity?.email ?? null };
  return isOperator(proof, env) ? { id: session.user.id, email: session.user.email.toLowerCase() } : null;
}

export type TargetKind = "mailbox" | "person" | "job" | "flag" | "announcement" | "incident" | "price" | "sample";
export type AdminResult = { ok: true; already?: boolean; id?: string } | { ok: false; code: "not_found" | "refused"; message: string };
export const notFoundResult = (what: string): AdminResult => ({ ok: false, code: "not_found", message: `That ${what} was not found.` });

/** Adds a line to the log. Pass the transaction of the change, so neither happens without the other. `detail` holds settings and counts, never text from a mailbox. */
export async function logAdmin(
  db: Queryable, by: Operator,
  entry: { action: string; reason: string; targetKind?: TargetKind; targetId?: string; mailboxId?: string | null; detail?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    "insert into admin_log (operator_id, operator_email, action, target_kind, target_id, mailbox_id, reason, detail) values ($1, $2, $3, $4, $5, $6, $7, $8)",
    [by.id, by.email, entry.action, entry.targetKind ?? null, entry.targetId ?? null, entry.mailboxId ?? null, entry.reason, JSON.stringify(entry.detail ?? {})],
  );
}

export type LogEntry = {
  id: string; at: Date; operator_email: string; action: string; target_kind: TargetKind | null; target_id: string | null; mailbox_id: string | null; reason: string; detail: Record<string, any>;
};
export type LogFilter = { action?: string; kind?: string; target?: string; operator?: string; before?: string; limit?: number };

/** Newest first. `before` is the id of the last line of the page before. */
export function listAdminLog(db: Queryable, filter: LogFilter = {}): Promise<LogEntry[]> {
  return adminQuery<LogEntry>(
    db,
    `select l.id::text as id, l.at, l.operator_email, l.action, l.target_kind, l.target_id, l.mailbox_id, l.reason, l.detail from admin_log l
     where ($1::text is null or l.action = $1) and ($2::text is null or l.target_kind = $2) and ($3::text is null or l.target_id = $3 or l.mailbox_id = $3)
       and ($4::text is null or l.operator_email = $4) and ($5::bigint is null or l.id < $5) order by l.id desc limit $6`,
    [filter.action || null, filter.kind || null, filter.target || null, filter.operator || null, /^\d{1,18}$/.test(filter.before ?? "") ? filter.before : null, Math.max(1, Math.min(5000, filter.limit ?? 50))],
  );
}
export async function logChoices(db: Queryable): Promise<{ actions: string[]; operators: string[] }> {
  const rows = await adminQuery<{ action: string; operator_email: string }>(db, "select distinct l.action, l.operator_email from admin_log l");
  return { actions: [...new Set(rows.map((row) => row.action))].sort(), operators: [...new Set(rows.map((row) => row.operator_email))].sort() };
}

// ---- looking at one customer -------------------------------------------------

/** After giving a reason, an operator may look at that one person or mailbox for this long. Every look is still written down. */
export const VIEW_MINUTES = 30;
export type CustomerKind = "mailbox" | "person";

/** Note why an operator is about to look at one customer. */
export async function openCustomer(db: Db, by: Operator, input: { kind: CustomerKind; id: string; reason: string }): Promise<AdminResult> {
  const table = input.kind === "mailbox" ? "mail_accounts" : "users";
  const found = await adminQuery(db, `select t.id from ${table} t where t.id = $1`, [input.id]);
  if (found.length === 0) return notFoundResult(input.kind);
  await logAdmin(db, by, { action: "customer_opened", targetKind: input.kind, targetId: input.id, mailboxId: input.kind === "mailbox" ? input.id : null, reason: input.reason });
  return { ok: true };
}

/**
 * To be called before anything about one customer is read. Returns the reason
 * this operator gave for this customer in the last half hour and writes the
 * look down, or null when a reason has to be asked for first.
 */
export async function lookAtCustomer(db: Db, by: Operator, kind: CustomerKind, id: string): Promise<string | null> {
  const [open] = await adminQuery<{ reason: string }>(
    db,
    `select l.reason from admin_log l where l.operator_id = $1 and l.action = 'customer_opened' and l.target_kind = $2 and l.target_id = $3
       and l.at > now() - make_interval(mins => $4) order by l.id desc limit 1`,
    [by.id, kind, id, VIEW_MINUTES],
  );
  if (!open) return null;
  await logAdmin(db, by, { action: "customer_viewed", targetKind: kind, targetId: id, mailboxId: kind === "mailbox" ? id : null, reason: open.reason });
  return open.reason;
}
