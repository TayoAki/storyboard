import {
  CalendarAccessLost, exchangeCode, GoogleCalendarReader, MicrosoftCalendarReader, readAllEvents, refreshTokens, SandboxCalendarReader, SERVICE_NAME, serviceKeys, type CalendarReader, type Fetch,
} from "@app/calendar";
import { DAY_MS, MINUTE_MS } from "@app/core";
import {
  BOOKING_EMAIL_JOB, CALENDAR_SYNC_JOB, CALENDAR_SYNC_MINUTES, claimBookingEmail, finishBookingEmail, getAccount, loadCalendarConnection, markCalendarSync, queueCalendarSync, sandboxCalendarRows,
  saveCalendarRefreshToken, saveOutsideCalendars, saveOutsideEvents, type Db,
} from "@app/db";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/** Booking emails, and reading outside calendars. */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

/**
 * Send one email a booking caused, at most once. It is marked "sending"
 * before the provider is called; a failure is recorded and left to the host,
 * because the provider may have sent it before failing.
 */
export async function sendBookingEmail(engine: Engine, payload: { accountId?: unknown; emailId?: unknown }): Promise<void> {
  if (typeof payload.accountId !== "string" || typeof payload.emailId !== "string") return;
  const { db } = engine;
  const email = await claimBookingEmail(db, payload.accountId, payload.emailId);
  if (!email) return;
  const account = await getAccount(db, payload.accountId);
  if (!account || account.status !== "active") return finishBookingEmail(db, email.id, { failed: "The mailbox is not connected." });
  let messageId: string;
  try {
    messageId = (await engine.providerFor(account).send({ to: email.to, subject: email.subject, body: email.body })).messageId;
  } catch (error) {
    return finishBookingEmail(db, email.id, { failed: errorText(error) });
  }
  // If this write fails, a later run finds the email still "sending" and marks it "unknown": it is not sent twice.
  await finishBookingEmail(db, email.id, { sent: messageId });
}
registerHandler(BOOKING_EMAIL_JOB, (engine, job) => sendBookingEmail(engine, job.payload));

/** How far back and ahead the copies reach. Bookings go at most a year ahead. */
const BACK_DAYS = 31;
const AHEAD_DAYS = 370;

async function readerFor(db: Db, accountId: string, connection: NonNullable<Awaited<ReturnType<typeof loadCalendarConnection>>>, fetcher: Fetch): Promise<CalendarReader> {
  if (connection.provider === "sandbox") return new SandboxCalendarReader({ events: (from, to) => sandboxCalendarRows(db, accountId, from, to) });
  const service = connection.provider;
  const keys = serviceKeys(service);
  if (!keys) throw new Error(`${SERVICE_NAME[service]} is not set up on this server.`);
  const grant = connection.grant();
  if (grant.kind === "none") throw new CalendarAccessLost(SERVICE_NAME[service]);
  const tokens = grant.kind === "code" ? await exchangeCode(service, keys, grant, fetcher) : await refreshTokens(service, keys, grant.token, fetcher);
  if (tokens.refreshToken) await saveCalendarRefreshToken(db, connection.id, tokens.refreshToken);
  else if (grant.kind === "code") throw new Error(`${SERVICE_NAME[service]} did not allow reading later on. Remove the connection and connect again.`);
  return service === "google" ? new GoogleCalendarReader(tokens.accessToken, fetcher) : new MicrosoftCalendarReader(tokens.accessToken, fetcher);
}

/** Copy a connection's calendars and events. Only reads from the service. The next read is queued whatever happens, unless access was lost. */
export async function syncCalendars(db: Db, payload: { accountId?: unknown; connectionId?: unknown }, now = new Date(), fetcher: Fetch = fetch): Promise<void> {
  const { accountId, connectionId } = payload;
  if (typeof accountId !== "string" || typeof connectionId !== "string") return;
  const connection = await loadCalendarConnection(db, accountId, connectionId);
  if (!connection) return; // removed while waiting
  let again = true;
  try {
    const reader = await readerFor(db, accountId, connection, fetcher);
    const window = { from: new Date(now.getTime() - BACK_DAYS * DAY_MS), to: new Date(now.getTime() + AHEAD_DAYS * DAY_MS) };
    const calendars = await reader.listCalendars();
    const ids = await saveOutsideCalendars(db, accountId, connectionId, calendars.map(({ id, name }) => ({ externalId: id, name })));
    for (const calendar of calendars) {
      const events = await readAllEvents(reader, { calendarId: calendar.id, ...window });
      await saveOutsideEvents(db, accountId, ids.get(calendar.id)!, window, events.map(({ id, ...event }) => ({ ...event, externalId: id })));
    }
    await markCalendarSync(db, connectionId, null);
  } catch (error) {
    again = !(error instanceof CalendarAccessLost);
    await markCalendarSync(db, connectionId, errorText(error));
  }
  if (again) await db.tx(async (tx) => {
    // Nothing is queued for a connection removed while it was being read.
    if ((await tx.query("select 1 from calendar_connections where id = $1 for update", [connectionId])).length) await queueCalendarSync(tx, accountId, connectionId, new Date(now.getTime() + CALENDAR_SYNC_MINUTES * MINUTE_MS));
  });
}
registerHandler(CALENDAR_SYNC_JOB, (engine, job) => syncCalendars(engine.db, job.payload));
