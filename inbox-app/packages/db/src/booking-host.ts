import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { calRefuse, type CalResult } from "./calendar-store";
import { maySendFor, responsibleUser } from "./booking-setup";
import { BOOKING_EMAIL_JOB } from "./booking-public";
import { enqueue } from "./queue";

/** Bookings as the host sees them. */

export type BookingView = "upcoming" | "past" | "cancelled" | "all";
export type HostBooking = {
  id: string; typeId: string | null; typeName: string; eventId: string | null; location: string; guestName: string; guestEmail: string; guestNote: string; guestTimezone: string;
  start: Date; end: Date; status: "confirmed" | "cancelled"; cancelledBy: "guest" | "host" | null; cancelReason: string | null; cancelledAt: Date | null; seen: boolean; sample: boolean; createdAt: Date;
};
const toHostBooking = (row: any): HostBooking => ({
  id: row.id, typeId: row.booking_type_id, typeName: row.type_name, eventId: row.event_id, location: row.location, guestName: row.guest_name, guestEmail: row.guest_email, guestNote: row.guest_note, guestTimezone: row.guest_timezone,
  start: row.starts_at, end: row.ends_at, status: row.status, cancelledBy: row.cancelled_by, cancelReason: row.cancel_reason, cancelledAt: row.cancelled_at, seen: row.seen_at !== null, sample: row.source === "sample", createdAt: row.created_at,
});

export const BOOKING_LIST_PAGE = 25;
const VIEW: Record<BookingView, string> = {
  upcoming: "status = 'confirmed' and ends_at > now()", past: "status = 'confirmed' and ends_at <= now()", cancelled: "status = 'cancelled'", all: "true",
};
export async function listBookings(db: Queryable, accountId: string, input: { view: BookingView; typeId?: string; query?: string; page?: number; limit?: number }): Promise<{ bookings: HostBooking[]; total: number }> {
  const like = input.query?.trim() ? `%${input.query.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = `mail_account_id = $1 and ${VIEW[input.view]} and ($2::text is null or booking_type_id = $2) and ($3::text is null or guest_name ilike $3 or guest_email ilike $3 or guest_note ilike $3)`;
  const params = [accountId, input.typeId || null, like];
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from bookings where ${where}`, params);
  const limit = input.limit ?? BOOKING_LIST_PAGE;
  const rows = await db.query(`select * from bookings where ${where} order by starts_at ${input.view === "upcoming" ? "asc" : "desc"}, id limit $4 offset $5`, [...params, limit, (Math.max(1, input.page ?? 1) - 1) * limit]);
  return { bookings: rows.map(toHostBooking), total: count!.n };
}
export async function bookingCounts(db: Queryable, accountId: string): Promise<Record<BookingView, number>> {
  const [row] = await db.query(`select ${Object.entries(VIEW).map(([name, where]) => `count(*) filter (where ${where})::int as "${name}"`).join(", ")} from bookings where mail_account_id = $1`, [accountId]);
  return row as Record<BookingView, number>;
}

export type BookingHistoryRow = { what: "booked" | "moved" | "cancelled"; who: "guest" | "host"; from: Date | null; to: Date | null; at: Date };
export type BookingEmailRow = { id: string; kind: "confirmed" | "moved" | "cancelled"; reader: "guest" | "host"; to: string; subject: string; status: "queued" | "sending" | "sent" | "failed" | "unknown" | "skipped"; note: string | null; canResend: boolean; createdAt: Date; finishedAt: Date | null };

export async function getBooking(db: Queryable, accountId: string, id: string): Promise<{ booking: HostBooking; history: BookingHistoryRow[]; emails: BookingEmailRow[] } | null> {
  const [row] = await db.query("select * from bookings where mail_account_id = $1 and id = $2", [accountId, id]);
  if (!row) return null;
  const [history, emails] = await Promise.all([
    db.query(`select what, who, from_time as "from", to_time as "to", at from booking_history where booking_id = $1 order by id`, [id]),
    db.query(
      `select id, kind, reader, to_email as "to", subject, status, note, (status in ('failed', 'unknown') and body is not null and revision = $2) as "canResend", created_at as "createdAt", finished_at as "finishedAt"
       from booking_emails where booking_id = $1 order by created_at, id`,
      [id, row.revision],
    ),
  ]);
  return { booking: toHostBooking(row), history: history as BookingHistoryRow[], emails: emails as BookingEmailRow[] };
}

export async function markBookingSeen(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("update bookings set seen_at = coalesce(seen_at, now()) where mail_account_id = $1 and id = $2 returning id", [accountId, id])).length > 0;
}

/** Ask for a failed or interrupted email once more. A person decides this, after checking the Sent folder; the app never does. */
export async function resendBookingEmail(db: Db, accountId: string, emailId: string): Promise<CalResult> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update booking_emails e set status = 'queued', note = null, finished_at = null, authorised_by = $3 from bookings b
       where e.id = $1 and e.mail_account_id = $2 and b.id = e.booking_id and e.status in ('failed', 'unknown') and e.body is not null and e.revision = b.revision and b.starts_at > now()
         and (e.kind = 'cancelled') = (b.status = 'cancelled') returning e.id`,
      [emailId, accountId, await responsibleUser(tx, accountId)],
    );
    if (rows.length === 0) return calRefuse("This email cannot be sent again. The booking may have changed since.");
    await enqueue(tx, { type: BOOKING_EMAIL_JOB, key: `${BOOKING_EMAIL_JOB}:${emailId}:${randomUUID()}`, payload: { accountId, emailId } });
    return { ok: true as const };
  });
}

// ---- used by the worker ----

export type ClaimedBookingEmail = { id: string; to: string; subject: string; body: string };
/**
 * Take one email to send it, at most once. A run that finds it already being
 * sent was interrupted: it is marked "unknown" and left for the person. An
 * email overtaken by a later change is dropped instead of sent, and so is one
 * resting on somebody who has lost the right to send.
 */
export async function claimBookingEmail(db: Db, accountId: string, emailId: string): Promise<ClaimedBookingEmail | null> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select e.*, b.status as booking_status, b.revision as booking_revision from booking_emails e join bookings b on b.id = e.booking_id where e.id = $1 and e.mail_account_id = $2 for update of e", [emailId, accountId]);
    if (!row) return null;
    if (row.status === "sending") {
      await tx.query("update booking_emails set status = 'unknown', note = 'Interrupted while sending. It was not sent again, to avoid two emails. Check your Sent folder.', finished_at = now() where id = $1", [emailId]);
      return null;
    }
    if (row.status !== "queued") return null;
    if (row.revision !== row.booking_revision || (row.kind !== "cancelled" && row.booking_status === "cancelled")) {
      await tx.query("update booking_emails set status = 'skipped', note = 'The booking changed before this was sent, so only the newer email went out.', body = null, finished_at = now() where id = $1", [emailId]);
      return null;
    }
    if (!(await maySendFor(tx, accountId, row.authorised_by))) {
      await tx.query("update booking_emails set status = 'skipped', note = 'Not sent: the person it relied on may no longer send email from this mailbox.', body = null, finished_at = now() where id = $1", [emailId]);
      return null;
    }
    await tx.query("update booking_emails set status = 'sending' where id = $1", [emailId]);
    return { id: row.id, to: row.to_email, subject: row.subject, body: row.body };
  });
}
/** Sent: the text goes, because it holds the guest's links. Failed: it is kept so the host can try again. */
export async function finishBookingEmail(db: Queryable, id: string, result: { sent: string } | { failed: string }): Promise<void> {
  if ("sent" in result) await db.query("update booking_emails set status = 'sent', message_id = $2, body = null, note = null, finished_at = now() where id = $1 and status = 'sending'", [id, result.sent]);
  else await db.query("update booking_emails set status = 'failed', note = $2, finished_at = now() where id = $1 and status = 'sending'", [id, result.failed.slice(0, 500)]);
}
