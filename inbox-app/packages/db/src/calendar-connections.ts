import { randomUUID } from "node:crypto";
import { MINUTE_MS, plainLine, plainText } from "@app/core";
import { calRefuse, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";
import { canEncrypt, decryptSecret, encryptSecret } from "./notify";
import { enqueue } from "./queue";
import { getAccount } from "./repo";

/**
 * Outside calendars: which are connected, and the copies kept of them. The
 * worker reads the services (apps/worker/src/features/calendar.ts); nothing
 * is ever written to them.
 */

export const CALENDAR_SYNC_JOB = "calendar-sync";
export const CALENDAR_SYNC_MINUTES = 15;
export type CalendarProviderId = "sandbox" | "google" | "microsoft";
export type CalendarConnection = { id: string; provider: CalendarProviderId; label: string; status: "connecting" | "active" | "error"; lastSyncedAt: Date | null; lastError: string | null; calendars: number; events: number; createdAt: Date };

export async function listCalendarConnections(db: Queryable, accountId: string): Promise<CalendarConnection[]> {
  const rows = await db.query(
    `select x.*, (select count(*)::int from calendars c where c.connection_id = x.id) as calendars, (select count(*)::int from calendar_events e join calendars c on c.id = e.calendar_id where c.connection_id = x.id) as events
     from calendar_connections x where x.mail_account_id = $1 order by x.created_at, x.id`,
    [accountId],
  );
  return rows.map((row) => ({ id: row.id, provider: row.provider, label: row.label, status: row.status, lastSyncedAt: row.last_synced_at, lastError: row.last_error, calendars: row.calendars, events: row.events, createdAt: row.created_at }));
}

/** Queue a read of one connection: now, and from then on every 15 minutes (the worker queues the next). */
export async function queueCalendarSync(tx: Queryable, accountId: string, connectionId: string, runAt?: Date): Promise<void> {
  await tx.query("delete from jobs where type = $1 and status = 'queued' and payload->>'connectionId' = $2", [CALENDAR_SYNC_JOB, connectionId]);
  await enqueue(tx, { type: CALENDAR_SYNC_JOB, key: `${CALENDAR_SYNC_JOB}:${connectionId}:${randomUUID()}`, payload: { accountId, connectionId }, runAt, maxAttempts: 1 });
}

const MAX_CONNECTIONS = 5;
/** Connect a sandbox account to the built-in outside calendar, putting a few events in it the first time. */
export async function connectSandboxCalendar(db: Db, accountId: string, now = new Date()): Promise<CalResult<{ id: string }>> {
  return db.tx(async (tx) => {
    const account = await getAccount(tx, accountId);
    if (account?.provider !== "sandbox") return calRefuse("Only a sandbox mailbox can use the test calendar.");
    await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
    if ((await tx.query("select 1 from calendar_connections where mail_account_id = $1 and provider = 'sandbox'", [accountId])).length) return calRefuse("The test calendar is already connected.");
    const day = (offset: number, hour: number, minutes: number) => { const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset, hour)); return [start, new Date(start.getTime() + minutes * MINUTE_MS)] as const; };
    if (!(await tx.query("select 1 from sandbox_calendar_events where mail_account_id = $1 limit 1", [accountId])).length)
      for (const [title, location, [start, end]] of [["School concert", "Town hall", day(2, 16, 90)], ["Car service", "Harbour Garage", day(3, 7, 60)], ["Dentist", "14 Mill Street", day(6, 9, 45)], ["Dinner with Rosa", "", day(9, 18, 120)]] as const)
        await tx.query("insert into sandbox_calendar_events (id, mail_account_id, title, location, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6)", [`sce_${randomUUID()}`, accountId, title, location, start, end]);
    const id = `cc_${randomUUID()}`;
    await tx.query("insert into calendar_connections (id, mail_account_id, provider, label) values ($1, $2, 'sandbox', 'Test calendar service')", [id, accountId]);
    await queueCalendarSync(tx, accountId, id);
    return { ok: true as const, id };
  });
}

/** Back from Google or Microsoft with a one-time code: keep it encrypted for the worker, which is the one that talks to them. */
export async function saveCalendarCode(db: Db, accountId: string, input: { provider: "google" | "microsoft"; code: string; verifier: string; redirectUri: string }): Promise<CalResult<{ id: string }>> {
  if (!canEncrypt()) return calRefuse("The server has no encryption key (APP_ENCRYPTION_KEY), so calendars cannot be connected.");
  return db.tx(async (tx) => {
    await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
    if ((await tx.query("select 1 from calendar_connections where mail_account_id = $1", [accountId])).length >= MAX_CONNECTIONS) return calRefuse(`You can connect up to ${MAX_CONNECTIONS} calendar services.`);
    const id = `cc_${randomUUID()}`;
    await tx.query("insert into calendar_connections (id, mail_account_id, provider, label, auth_code_enc) values ($1, $2, $3, $4, $5)", [id, accountId, input.provider, input.provider === "google" ? "Google Calendar" : "Microsoft calendar",
      encryptSecret(JSON.stringify({ code: input.code, verifier: input.verifier, redirectUri: input.redirectUri }), id)]);
    await queueCalendarSync(tx, accountId, id);
    return { ok: true as const, id };
  });
}

export async function requestCalendarSync(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select id from calendar_connections where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return false;
    await queueCalendarSync(tx, accountId, id);
    return true;
  });
}
/** Forget a connection, its key and the copies of its calendars. */
export async function removeCalendarConnection(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    await tx.query("delete from jobs where type = $1 and status = 'queued' and payload->>'connectionId' = $2 and payload->>'accountId' = $3", [CALENDAR_SYNC_JOB, id, accountId]);
    return (await tx.query("delete from calendar_connections where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
  });
}

// ---- used by the worker ----

export type StoredGrant = { kind: "code"; code: string; verifier: string; redirectUri: string } | { kind: "refresh"; token: string } | { kind: "none" };
export async function loadCalendarConnection(db: Queryable, accountId: string, id: string): Promise<{ id: string; provider: CalendarProviderId; grant: () => StoredGrant } | null> {
  const [row] = await db.query("select * from calendar_connections where id = $1 and mail_account_id = $2", [id, accountId]);
  if (!row) return null;
  return {
    id: row.id, provider: row.provider,
    grant: () => (row.refresh_token_enc ? { kind: "refresh", token: decryptSecret(row.refresh_token_enc, id) } : row.auth_code_enc ? { kind: "code", ...JSON.parse(decryptSecret(row.auth_code_enc, id)) } : { kind: "none" }),
  };
}
/** The code works once, so it goes the moment there is something to replace it. */
export const saveCalendarRefreshToken = (db: Queryable, id: string, token: string) => db.query("update calendar_connections set refresh_token_enc = $2, auth_code_enc = null where id = $1", [id, encryptSecret(token, id)]);
export const markCalendarSync = (db: Queryable, id: string, error: string | null) =>
  db.query("update calendar_connections set status = case when $2::text is null then 'active' else 'error' end, last_error = $2, last_synced_at = case when $2::text is null then now() else last_synced_at end where id = $1", [id, error?.slice(0, 500) ?? null]);

export type OutsideCalendarCopy = { externalId: string; name: string };
export type OutsideEventCopy = { externalId: string; title: string; description: string; location: string; allDay: boolean; startsAt: Date; endsAt: Date; startDate: string | null; endDate: string | null; timezone: string; busy: boolean; tentative: boolean };

/** Bring the list of outside calendars up to date. Names the person changed here are theirs only in colour and switches; the name follows the service. */
export async function saveOutsideCalendars(db: Db, accountId: string, connectionId: string, found: OutsideCalendarCopy[]): Promise<Map<string, string>> {
  return db.tx(async (tx) => {
    const ids = new Map<string, string>();
    for (const [index, calendar] of found.entries()) {
      const [row] = await tx.query(
        `insert into calendars (id, mail_account_id, name, color, connection_id, external_id) values ($1, $2, $3, $4, $5, $6)
         on conflict (connection_id, external_id) do update set name = excluded.name returning id`,
        [`cal_${randomUUID()}`, accountId, plainLine(calendar.name, 80) || "Calendar", ((index + 3) % 6) + 1, connectionId, calendar.externalId],
      );
      ids.set(calendar.externalId, row!.id);
    }
    await tx.query("delete from calendars where connection_id = $1 and not (external_id = any($2))", [connectionId, found.map((calendar) => calendar.externalId)]);
    return ids;
  });
}

/** Replace a calendar's copy between two moments with what the service just said. Events are matched by their outside id. */
export async function saveOutsideEvents(db: Db, accountId: string, calendarId: string, window: { from: Date; to: Date }, events: OutsideEventCopy[]): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("select id from calendars where id = $1 for update", [calendarId]);
    await tx.query("delete from calendar_events where calendar_id = $1 and ends_at > $2 and starts_at < $3 and not (uid = any($4))", [calendarId, window.from, window.to, events.map((event) => event.externalId)]);
    for (const event of events) {
      await tx.query(
        `insert into calendar_events (id, mail_account_id, calendar_id, uid, title, description, location, all_day, starts_at, ends_at, start_date, end_date, timezone, busy, tentative, source)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'outside')
         on conflict (calendar_id, uid, coalesce(occurrence_key, '')) do update set title = excluded.title, description = excluded.description, location = excluded.location, all_day = excluded.all_day, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
           start_date = excluded.start_date, end_date = excluded.end_date, timezone = excluded.timezone, busy = excluded.busy, tentative = excluded.tentative, updated_at = now()`,
        [`evt_${randomUUID()}`, accountId, calendarId, event.externalId.slice(0, 1000), plainLine(event.title, 200) || "(no title)", plainText(event.description, 5000), plainLine(event.location, 300), event.allDay, event.startsAt, event.endsAt, event.startDate, event.endDate, event.timezone, event.busy, event.tentative],
      );
    }
  });
}
export const sandboxCalendarRows = (db: Queryable, accountId: string, from: Date, to: Date) =>
  db.query<{ id: string; title: string; location: string; all_day: boolean; starts_at: Date; ends_at: Date }>("select * from sandbox_calendar_events where mail_account_id = $1 and starts_at < $3 and ends_at > $2 order by starts_at, id", [accountId, from, to]);
