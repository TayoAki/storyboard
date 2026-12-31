import { createHash, randomBytes, randomUUID } from "node:crypto";
import { BOOKING_LIMITS, guestEmail, hostEmail, knownZone, plainAddress, plainLine, plainText, type BookingMailKind } from "@app/core";
import { getBookingType, responsibleUser, toBookingPage, type BookingPage, type BookingType } from "./booking-setup";
import { bookRules, findPublicType, sourceFingerprint, typeSlots, withinRate } from "./booking-slots";
import { insertEvent } from "./calendar-events";
import { defaultCalendarId, getCalendarSettings } from "./calendar-store";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { getAccount } from "./repo";

/**
 * Making, moving and cancelling a booking. Guests are strangers: what they
 * send is cleaned, counted and never trusted, and what they get back never
 * says more than "free" or "not free".
 *
 * Double booking is stopped twice. All changes to one mailbox's bookings wait
 * for each other on the booking page's row, and free time is worked out again
 * after that wait. Under it the database itself refuses two live bookings
 * that overlap (bookings_never_overlap).
 */

export const BOOKING_EMAIL_JOB = "booking-email";
/** Why a guest's request was refused. The routes turn these into a status and plain words. */
export type BookingRefusal = "not_found" | "limited" | "taken" | "invalid";
export type BookingOutcome<T> = ({ ok: true } & T) | { ok: false; why: BookingRefusal; error: string };
const refuse = (why: BookingRefusal, error: string) => ({ ok: false as const, why, error });
const TAKEN = refuse("taken", "That time is no longer free. Choose another one.");
const NOT_FOUND = refuse("not_found", "This page was not found.");
const DEAD_LINK = refuse("not_found", "This link does not work any more. It may have been used, or a newer email may have a newer link.");
const LIMITED = refuse("limited", "Too many tries for now. Please wait a while and try again.");

export type GuestLinks = { cancel: string; reschedule: string };
export type BookedView = { typeName: string; hostName: string; start: Date; end: Date; location: string; emailed: boolean; links: GuestLinks };

const newToken = () => randomBytes(32).toString("base64url");
export const bookingTokenHash = (token: string, purpose: "cancel" | "reschedule") => createHash("sha256").update(`${purpose}:${token}`).digest("hex");
const looksLikeToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

/** Paths a guest can use; the web app and the emails put the app's address in front. */
const pathsFor = (tokens: { cancel: string; reschedule: string }): GuestLinks => ({ cancel: `/book/cancel/${tokens.cancel}`, reschedule: `/book/reschedule/${tokens.reschedule}` });

type BookingRow = {
  id: string; mail_account_id: string; booking_type_id: string | null; event_id: string | null; type_name: string; location: string; guest_name: string; guest_email: string; guest_timezone: string; starts_at: Date; ends_at: Date; status: string; revision: number; guest_moves: number;
};

/** Everything that changes this mailbox's bookings goes through here, one at a time. */
async function lockPage(tx: Queryable, accountId: string): Promise<BookingPage | null> {
  const [row] = await tx.query("select * from booking_pages where mail_account_id = $1 for update", [accountId]);
  return row ? toBookingPage(row) : null;
}

/**
 * Queue the emails a change causes, in the same transaction. The guest's
 * counts against the daily cap; past it the row is kept as "skipped" so the
 * host can see it. Returns whether the guest will get one.
 */
async function queueEmails(tx: Queryable, input: {
  booking: BookingRow; page: BookingPage; kind: BookingMailKind; by: "guest" | "host"; hostZone: string; origin: string | null; tokens?: { cancel: string; reschedule: string }; previousStart?: Date; reason?: string | null; typeSlug?: string | null;
}): Promise<boolean> {
  const { booking, page, kind, origin } = input;
  const account = await getAccount(tx, booking.mail_account_id);
  if (!account) return false;
  // A guest acts on the word of whoever published the type; for a type since deleted, on the owner's.
  const [published] = input.by === "guest" ? await tx.query<{ published_by: string | null }>("select published_by from booking_types where id = $1", [booking.booking_type_id]) : [];
  const authorisedBy = published ? published.published_by : await responsibleUser(tx, account.id);
  const shared = { kind, typeName: booking.type_name, hostName: page.hostName, start: booking.starts_at, end: booking.ends_at, previousStart: input.previousStart, guestZone: booking.guest_timezone, hostZone: input.hostZone, location: booking.location, reason: input.reason };
  const [sent] = await tx.query<{ n: number }>("select count(*)::int as n from booking_emails where mail_account_id = $1 and reader = 'guest' and status <> 'skipped' and created_at > now() - interval '24 hours'", [account.id]);
  const allowed = sent!.n < page.guestEmailCap;
  const paths = input.tokens && pathsFor(input.tokens);
  const guest = guestEmail({ ...shared, links: origin && paths ? { cancel: origin + paths.cancel, reschedule: origin + paths.reschedule } : null, bookAgain: origin && input.typeSlug ? `${origin}/book/${page.handle}/${input.typeSlug}` : null });
  const add = async (reader: "guest" | "host", to: string, mail: { subject: string; body: string }, skipped: string | null) => {
    const id = `be_${randomUUID()}`;
    const made = await tx.query(
      `insert into booking_emails (id, mail_account_id, booking_id, kind, reader, revision, to_email, subject, body, status, note, authorised_by, finished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, case when $10 = 'skipped' then now() end) on conflict (booking_id, kind, reader, revision) do nothing returning id`,
      [id, account.id, booking.id, kind, reader, booking.revision, to, mail.subject, skipped ? null : mail.body, skipped ? "skipped" : "queued", skipped, authorisedBy],
    );
    if (made.length && !skipped) await enqueue(tx, { type: BOOKING_EMAIL_JOB, key: `${BOOKING_EMAIL_JOB}:${id}`, payload: { accountId: account.id, emailId: id } });
  };
  await add("guest", booking.guest_email, guest, allowed ? null : "Your daily limit for emails to guests was reached.");
  if (input.by === "guest" && page.tellHost) await add("host", account.email, hostEmail({ ...shared, guestName: booking.guest_name, guestEmail: booking.guest_email, page: origin ? `${origin}/calendar/booking/bookings/${booking.id}` : null }), null);
  return allowed;
}

const history = (tx: Queryable, bookingId: string, what: "booked" | "moved" | "cancelled", who: "guest" | "host", from: Date | null, to: Date | null) =>
  tx.query("insert into booking_history (booking_id, what, who, from_time, to_time) values ($1, $2, $3, $4, $5)", [bookingId, what, who, from, to]);
const isOverlap = (error: unknown) => (error as { code?: string }).code === "23P01";

export type GuestInput = { name: unknown; email: unknown; note: unknown; timezone: unknown };
export type CreateBookingInput = { handle: string; slug: string; start: Date; guest: GuestInput; /** The caller's network address. */ source: string; /** Where the app is reachable, for links in emails. */ origin: string | null; now?: Date };

export async function createBooking(db: Db, input: CreateBookingInput): Promise<BookingOutcome<BookedView>> {
  const now = input.now ?? new Date();
  const found = await findPublicType(db, input.handle, input.slug);
  if (!found) return NOT_FOUND;
  if (!(await withinRate(db, found.accountId, bookRules(sourceFingerprint(found.accountId, input.source), found.type.id), now))) return LIMITED;
  const name = plainLine(input.guest.name, BOOKING_LIMITS.guestName);
  const email = plainAddress(input.guest.email);
  if (!name) return refuse("invalid", "Enter your name.");
  if (!email) return refuse("invalid", "Enter one email address, such as name@example.com.");
  if (Number.isNaN(input.start.getTime())) return refuse("invalid", "Choose a time.");
  const guest = { name, email, note: plainText(input.guest.note, BOOKING_LIMITS.guestNote), zone: knownZone(input.guest.timezone) ?? found.hostZone };
  return insertBooking(db, { ...found, guest, start: input.start, origin: input.origin, now, source: "guest" });
}

/** Shared by the public page and the sample data. The time is checked again after waiting for the lock. */
export async function insertBooking(db: Db, input: {
  accountId: string; type: BookingType; hostZone: string; guest: { name: string; email: string; note: string; zone: string }; start: Date; origin: string | null; now: Date; source: "guest" | "sample";
}): Promise<BookingOutcome<BookedView>> {
  const { accountId, guest, start } = input;
  try {
    return await db.tx(async (tx) => {
      const page = await lockPage(tx, accountId);
      // Read again under the lock: the type may have been changed or switched off while waiting.
      const type = await getBookingType(tx, accountId, input.type.id);
      if (!page || !type || (input.source === "guest" && !offered(page, type))) return NOT_FOUND;
      if (input.source === "guest") {
        const [same] = await tx.query<{ n: number }>("select count(*)::int as n from bookings where mail_account_id = $1 and guest_email = $2 and created_at > now() - interval '24 hours'", [accountId, guest.email]);
        if (same!.n >= 5) return LIMITED;
      }
      const slots = await typeSlots(tx, accountId, type, { from: start, to: new Date(start.getTime() + 1), now: input.now });
      if (!slots.some((slot) => slot.getTime() === start.getTime())) return TAKEN;
      const end = new Date(start.getTime() + type.minutes * 60_000);
      const id = `bk_${randomUUID()}`;
      const tokens = { cancel: newToken(), reschedule: newToken() };
      const eventId = await insertEvent(tx, accountId, type.calendarId ?? (await defaultCalendarId(tx, accountId)), {
        title: `${type.name}: ${guest.name}`, description: guest.note ? `Note from the guest:\n${guest.note}` : "", location: type.location, allDay: false, startsAt: start, endsAt: end, startDate: null, endDate: null,
        timezone: input.hostZone, repeat: null, repeatEndsAt: null, exdates: [], busy: true, people: [{ email: guest.email, name: guest.name, organizer: false }], source: "booking",
      });
      const [booking] = await tx.query<BookingRow>(
        `insert into bookings (id, mail_account_id, booking_type_id, event_id, type_name, location, guest_name, guest_email, guest_note, guest_timezone, starts_at, ends_at, buffer_before, buffer_after, cancel_token_hash, reschedule_token_hash, source, seen_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, case when $17 = 'sample' then now() end) returning *`,
        [id, accountId, type.id, eventId, type.name, type.location, guest.name, guest.email, guest.note, guest.zone, start, end, type.bufferBefore, type.bufferAfter, bookingTokenHash(tokens.cancel, "cancel"), bookingTokenHash(tokens.reschedule, "reschedule"), input.source],
      );
      await history(tx, id, "booked", "guest", null, start);
      const emailed = input.source === "sample" ? false : await queueEmails(tx, { booking: booking!, page, kind: "confirmed", by: "guest", hostZone: input.hostZone, origin: input.origin, tokens });
      return { ok: true as const, typeName: type.name, hostName: page.hostName, start, end, location: type.location, emailed, links: pathsFor(tokens) };
    });
  } catch (error) {
    if (isOverlap(error)) return TAKEN;
    throw error;
  }
}

// ---- links in the guest's email ----

/** Whether guests can use a type right now: the page and the type are on, and its publisher may still send from the mailbox. */
const offered = (page: BookingPage, type: BookingType) => page.enabled && type.enabled && !type.stopped;

export type LinkedBooking = { id: string; accountId: string; typeId: string | null; /** The type to pick a new time from; null when it is no longer offered. */ type: BookingType | null; typeName: string; hostName: string; start: Date; end: Date; location: string; guestZone: string };

/** The booking a link is for. Each link works for one purpose, for a live booking that has not started. A new time can only be picked while whoever published its type may still send from the mailbox. */
export async function bookingByToken(db: Queryable, token: unknown, purpose: "cancel" | "reschedule", now = new Date()): Promise<LinkedBooking | null> {
  if (!looksLikeToken(token)) return null;
  const [row] = await db.query(
    `select b.*, to_jsonb(p) as page from bookings b join booking_pages p on p.mail_account_id = b.mail_account_id
     where b.${purpose === "cancel" ? "cancel_token_hash" : "reschedule_token_hash"} = $1 and b.status = 'confirmed' and b.starts_at > $2`,
    [bookingTokenHash(token, purpose), now],
  );
  if (!row) return null;
  const page = toBookingPage(row.page);
  const type = row.booking_type_id ? await getBookingType(db, row.mail_account_id, row.booking_type_id) : null;
  // A guest can always call off a meeting; only a new time needs someone who may still offer it.
  if (type?.stopped && purpose === "reschedule") return null;
  return { id: row.id, accountId: row.mail_account_id, typeId: row.booking_type_id, type: type && offered(page, type) ? type : null, typeName: row.type_name, hostName: page.hostName, start: row.starts_at, end: row.ends_at, location: row.location, guestZone: row.guest_timezone };
}

/** End a live booking: free the time, remove its event, stop both links, tell the other side. Call with the page locked. */
async function endBooking(tx: Queryable, accountId: string, bookingId: string, page: BookingPage, by: "guest" | "host", reason: string | null, origin: string | null): Promise<boolean> {
  const [booking] = await tx.query<BookingRow>(
    `update bookings set status = 'cancelled', cancelled_by = $3, cancel_reason = $4, cancelled_at = now(), cancel_token_hash = null, reschedule_token_hash = null
     where id = $1 and mail_account_id = $2 and status = 'confirmed' returning *`,
    [bookingId, accountId, by, reason],
  );
  if (!booking) return false;
  await tx.query("delete from calendar_events where id = $1 and mail_account_id = $2", [booking.event_id, accountId]);
  await history(tx, bookingId, "cancelled", by, booking.starts_at, null);
  const { timezone } = await getCalendarSettings(tx, accountId);
  const type = booking.booking_type_id ? await getBookingType(tx, accountId, booking.booking_type_id) : null;
  await queueEmails(tx, { booking, page, kind: "cancelled", by, hostZone: timezone, origin, reason, typeSlug: type && offered(page, type) ? type.slug : null });
  return true;
}

export async function cancelByToken(db: Db, input: { token: unknown; origin: string | null; now?: Date }): Promise<BookingOutcome<object>> {
  const linked = await bookingByToken(db, input.token, "cancel", input.now);
  if (!linked) return DEAD_LINK;
  return db.tx(async (tx) => {
    const page = await lockPage(tx, linked.accountId);
    // The link may have been used while this waited.
    if (!page || (await bookingByToken(tx, input.token, "cancel", input.now))?.id !== linked.id) return DEAD_LINK;
    return (await endBooking(tx, linked.accountId, linked.id, page, "guest", null, input.origin)) ? { ok: true as const } : DEAD_LINK;
  });
}

/** Give a live booking a new time and new links. Call with the page locked. */
async function moveBooking(tx: Queryable, input: { accountId: string; bookingId: string; page: BookingPage; start: Date; by: "guest" | "host"; origin: string | null; now: Date }): Promise<BookingOutcome<BookedView>> {
  const { accountId, bookingId, page, start, by } = input;
  const [old] = await tx.query<BookingRow>("select * from bookings where id = $1 and mail_account_id = $2 and status = 'confirmed'", [bookingId, accountId]);
  const type = old?.booking_type_id ? await getBookingType(tx, accountId, old.booking_type_id) : null;
  if (!old || !type || (by === "guest" && !offered(page, type))) return refuse("not_found", "This kind of booking is no longer offered, so it cannot be moved. Cancel it instead.");
  if (start.getTime() === old.starts_at.getTime()) return refuse("invalid", "That is the time it already has.");
  const slots = await typeSlots(tx, accountId, type, { from: start, to: new Date(start.getTime() + 1), now: input.now, except: bookingId });
  if (!slots.some((slot) => slot.getTime() === start.getTime())) return TAKEN;
  const end = new Date(start.getTime() + type.minutes * 60_000);
  const tokens = { cancel: newToken(), reschedule: newToken() };
  const [booking] = await tx.query<BookingRow>(
    `update bookings set starts_at = $3, ends_at = $4, buffer_before = $5, buffer_after = $6, cancel_token_hash = $7, reschedule_token_hash = $8, revision = revision + 1, guest_moves = guest_moves + $9, seen_at = case when $9 = 1 then null else seen_at end
     where id = $1 and mail_account_id = $2 returning *`,
    [bookingId, accountId, start, end, type.bufferBefore, type.bufferAfter, bookingTokenHash(tokens.cancel, "cancel"), bookingTokenHash(tokens.reschedule, "reschedule"), by === "guest" ? 1 : 0],
  );
  await tx.query("update calendar_events set starts_at = $3, ends_at = $4, updated_at = now() where id = $1 and mail_account_id = $2", [old.event_id, accountId, start, end]);
  await history(tx, bookingId, "moved", by, old.starts_at, start);
  const { timezone } = await getCalendarSettings(tx, accountId);
  const emailed = await queueEmails(tx, { booking: booking!, page, kind: "moved", by, hostZone: timezone, origin: input.origin, tokens, previousStart: old.starts_at });
  return { ok: true, typeName: old.type_name, hostName: page.hostName, start, end, location: old.location, emailed, links: pathsFor(tokens) };
}

async function guarded<T>(work: () => Promise<BookingOutcome<T>>): Promise<BookingOutcome<T>> {
  try {
    return await work();
  } catch (error) {
    if (isOverlap(error)) return TAKEN;
    throw error;
  }
}

export async function rescheduleByToken(db: Db, input: { token: unknown; start: Date; source: string; origin: string | null; now?: Date }): Promise<BookingOutcome<BookedView>> {
  const now = input.now ?? new Date();
  const linked = await bookingByToken(db, input.token, "reschedule", now);
  if (!linked) return DEAD_LINK;
  if (Number.isNaN(input.start.getTime())) return refuse("invalid", "Choose a time.");
  if (!(await withinRate(db, linked.accountId, bookRules(sourceFingerprint(linked.accountId, input.source), linked.typeId ?? "none"), now))) return LIMITED;
  return guarded(() => db.tx(async (tx) => {
    const page = await lockPage(tx, linked.accountId);
    if (!page || (await bookingByToken(tx, input.token, "reschedule", now))?.id !== linked.id) return DEAD_LINK;
    const [moves] = await tx.query<{ guest_moves: number }>("select guest_moves from bookings where id = $1", [linked.id]);
    if (moves!.guest_moves >= BOOKING_LIMITS.guestMoves) return refuse("limited", "This booking was already moved several times. Cancel it and book again, or write to your host.");
    return moveBooking(tx, { accountId: linked.accountId, bookingId: linked.id, page, start: input.start, by: "guest", origin: input.origin, now });
  }));
}

// ---- the host ----

export async function hostCancelBooking(db: Db, accountId: string, bookingId: string, input: { reason: string; origin: string | null }): Promise<BookingOutcome<object>> {
  return db.tx(async (tx) => {
    const page = await lockPage(tx, accountId);
    const done = page && (await endBooking(tx, accountId, bookingId, page, "host", plainLine(input.reason, 500) || null, input.origin));
    return done ? { ok: true as const } : refuse("not_found", "That booking was not found, or it is already cancelled.");
  });
}

/** The host may use any free time of the type; the guest is told. */
export async function hostMoveBooking(db: Db, accountId: string, bookingId: string, input: { start: Date; origin: string | null; now?: Date }): Promise<BookingOutcome<BookedView>> {
  if (Number.isNaN(input.start.getTime())) return refuse("invalid", "Choose a time.");
  return guarded(() => db.tx(async (tx) => {
    const page = await lockPage(tx, accountId);
    if (!page) return refuse("not_found", "That booking was not found.");
    return moveBooking(tx, { accountId, bookingId, page, start: input.start, by: "host", origin: input.origin, now: input.now ?? new Date() });
  }));
}

