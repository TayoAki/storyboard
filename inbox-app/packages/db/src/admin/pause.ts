import type { Db, Queryable } from "../db";
import { adminQuery } from "./columns";
import { logAdmin, notFoundResult, type AdminResult, type Operator } from "./log";

/**
 * Pausing one mailbox. The worker starts nothing for it from then on: the
 * database itself refuses the claim (migration 350, admin_job_claimed). What
 * is waiting is held with its original time and goes back exactly there on
 * resume. A job already running finishes, and what it queues next is held.
 */
export async function pauseMailbox(db: Db, by: Operator, input: { mailboxId: string; message: string; reason: string }): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    if ((await tx.query("select 1 from mail_accounts where id = $1", [input.mailboxId])).length === 0) return notFoundResult("mailbox");
    const made = await tx.query("insert into admin_mailbox_pauses (mailbox_id, message, paused_by) values ($1, $2, $3) on conflict (mailbox_id) do nothing returning mailbox_id", [input.mailboxId, input.message, by.email]);
    if (made.length === 0) return { ok: true, already: true };
    await logAdmin(tx, by, { action: "mailbox_paused", targetKind: "mailbox", targetId: input.mailboxId, mailboxId: input.mailboxId, reason: input.reason, detail: { message: input.message } });
    return { ok: true };
  });
}
export async function resumeMailbox(db: Db, by: Operator, input: { mailboxId: string; reason: string }): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    if ((await tx.query("select 1 from mail_accounts where id = $1", [input.mailboxId])).length === 0) return notFoundResult("mailbox");
    const gone = await tx.query("delete from admin_mailbox_pauses where mailbox_id = $1 returning mailbox_id", [input.mailboxId]);
    if (gone.length === 0) return { ok: true, already: true };
    await logAdmin(tx, by, { action: "mailbox_resumed", targetKind: "mailbox", targetId: input.mailboxId, mailboxId: input.mailboxId, reason: input.reason });
    return { ok: true };
  });
}

/** For the customer's own screens: that their mailbox is paused, since when and why. Not who did it. */
export async function mailboxPause(db: Queryable, mailboxId: string): Promise<{ message: string; since: Date } | null> {
  const [row] = await db.query<{ message: string; since: Date }>("select message, paused_at as since from admin_mailbox_pauses where mailbox_id = $1", [mailboxId]);
  return row ?? null;
}
export type PauseRow = { mailbox_id: string; message: string; paused_by: string; paused_at: Date; held: number; running: number };
export async function pauseDetails(db: Queryable, mailboxId: string): Promise<PauseRow | null> {
  const [row] = await adminQuery<PauseRow>(
    db,
    `select p.mailbox_id, p.message, p.paused_by, p.paused_at,
       (select count(*) from jobs j where j.mailbox_id = p.mailbox_id and j.status = 'queued' and j.held_run_at is not null)::int as held,
       (select count(*) from jobs j where j.mailbox_id = p.mailbox_id and j.status = 'running')::int as running
     from admin_mailbox_pauses p where p.mailbox_id = $1`,
    [mailboxId],
  );
  return row ?? null;
}
