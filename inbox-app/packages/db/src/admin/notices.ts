import type { Db, Queryable } from "../db";
import { adminQuery } from "./columns";
import { logAdmin, notFoundResult, type AdminResult, type Operator } from "./log";

// ---- announcements: plain text at the top of every screen of the app -----------

export type AnnouncementTone = "info" | "warn" | "bad";
export type Announcement = { id: string; title: string; body: string; tone: AnnouncementTone; starts_at: Date; ends_at: Date | null };
export type AnnouncementRow = Announcement & { created_by: string; created_at: Date; updated_at: Date; state: "planned" | "showing" | "ended" };
export type AnnouncementInput = { title: string; body: string; tone: AnnouncementTone; startsAt: Date | null; endsAt: Date | null };

/** What every signed-in person should see now. No author: that is for the operators. */
export const currentAnnouncements = (db: Queryable) =>
  db.query<Announcement>("select id, title, body, tone, starts_at, ends_at from admin_announcements where starts_at <= now() and (ends_at is null or ends_at > now()) order by array_position(array['bad', 'warn', 'info'], tone), starts_at desc limit 5");

const ANNOUNCEMENT = `select a.id, a.title, a.body, a.tone, a.starts_at, a.ends_at, a.created_by, a.created_at, a.updated_at,
  case when a.ends_at <= now() then 'ended' when a.starts_at > now() then 'planned' else 'showing' end as state from admin_announcements a`;
export const listAnnouncements = (db: Queryable) => adminQuery<AnnouncementRow>(db, `${ANNOUNCEMENT} order by a.starts_at desc, a.id limit 200`);
export const getAnnouncement = async (db: Queryable, id: string) => (await adminQuery<AnnouncementRow>(db, `${ANNOUNCEMENT} where a.id = $1`, [id]))[0] ?? null;

const facts = (input: AnnouncementInput) => ({ title: input.title, tone: input.tone, startsAt: input.startsAt, endsAt: input.endsAt });
/** `id` comes from the form, so pressing the button twice makes one announcement. */
export async function createAnnouncement(db: Db, by: Operator, id: string, input: AnnouncementInput, reason: string): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    const made = await tx.query(
      "insert into admin_announcements (id, title, body, tone, starts_at, ends_at, created_by) values ($1, $2, $3, $4, coalesce($5, now()), $6, $7) on conflict (id) do nothing returning id",
      [id, input.title, input.body, input.tone, input.startsAt, input.endsAt, by.email],
    );
    if (made.length === 0) return { ok: true, already: true, id };
    await logAdmin(tx, by, { action: "announcement_made", targetKind: "announcement", targetId: id, reason, detail: facts(input) });
    return { ok: true, id };
  });
}
export async function changeAnnouncement(db: Db, by: Operator, id: string, input: AnnouncementInput, reason: string): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    const rows = await tx.query(
      "update admin_announcements set title = $2, body = $3, tone = $4, starts_at = coalesce($5, starts_at), ends_at = $6, updated_at = now() where id = $1 returning id",
      [id, input.title, input.body, input.tone, input.startsAt, input.endsAt],
    );
    if (rows.length === 0) return notFoundResult("announcement");
    await logAdmin(tx, by, { action: "announcement_changed", targetKind: "announcement", targetId: id, reason, detail: facts(input) });
    return { ok: true, id };
  });
}
export async function endAnnouncement(db: Db, by: Operator, id: string, reason: string): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    const rows = await tx.query("update admin_announcements set ends_at = now(), starts_at = least(starts_at, now()), updated_at = now() where id = $1 and (ends_at is null or ends_at > now()) returning id", [id]);
    if (rows.length === 0) return (await getAnnouncement(tx, id)) ? { ok: true, already: true } : notFoundResult("announcement");
    await logAdmin(tx, by, { action: "announcement_ended", targetKind: "announcement", targetId: id, reason });
    return { ok: true };
  });
}

// ---- incidents: the operators' own notes ----------------------------------------

export type IncidentStatus = "open" | "watching" | "resolved";
export type IncidentRow = { id: string; title: string; severity: "minor" | "major"; status: IncidentStatus; started_at: Date; resolved_at: Date | null; created_by: string; notes: number };
export type IncidentNote = { id: string; body: string; status: IncidentStatus; by_email: string; at: Date };

const INCIDENT = `select i.id, i.title, i.severity, i.status, i.started_at, i.resolved_at, i.created_by, (select count(*) from admin_incident_notes n where n.incident_id = i.id)::int as notes from admin_incidents i`;
export const listIncidents = (db: Queryable, openOnly = false) => adminQuery<IncidentRow>(db, `${INCIDENT} where not $1 or i.status <> 'resolved' order by (i.status = 'resolved'), i.started_at desc limit 200`, [openOnly]);
export async function getIncident(db: Queryable, id: string): Promise<(IncidentRow & { entries: IncidentNote[] }) | null> {
  const [row] = await adminQuery<IncidentRow>(db, `${INCIDENT} where i.id = $1`, [id]);
  if (!row) return null;
  return { ...row, entries: await adminQuery<IncidentNote>(db, "select n.id, n.body, n.status, n.by_email, n.at from admin_incident_notes n where n.incident_id = $1 order by n.at desc, n.id", [id]) };
}

const short = (text: string) => (text.length < 5 ? `Note: ${text}` : text.slice(0, 200));
export async function openIncident(db: Db, by: Operator, id: string, input: { title: string; severity: "minor" | "major"; startedAt: Date | null; note: string }): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    const made = await tx.query("insert into admin_incidents (id, title, severity, started_at, created_by) values ($1, $2, $3, coalesce($4, now()), $5) on conflict (id) do nothing returning id", [id, input.title, input.severity, input.startedAt, by.email]);
    if (made.length === 0) return { ok: true, already: true, id };
    await tx.query("insert into admin_incident_notes (id, incident_id, body, status, by_email) values ($1, $2, $3, 'open', $4)", [`${id}:first`, id, input.note, by.email]);
    await logAdmin(tx, by, { action: "incident_opened", targetKind: "incident", targetId: id, reason: short(input.note), detail: { severity: input.severity } });
    return { ok: true, id };
  });
}
/** Notes are only added, never changed. The note is also the reason in the log. */
export async function addIncidentNote(db: Db, by: Operator, incidentId: string, note: { id: string; body: string; status: IncidentStatus }): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    const [incident] = await tx.query<{ status: string }>("select status from admin_incidents where id = $1 for update", [incidentId]);
    if (!incident) return notFoundResult("incident");
    const made = await tx.query("insert into admin_incident_notes (id, incident_id, body, status, by_email) values ($1, $2, $3, $4, $5) on conflict (id) do nothing returning id", [note.id, incidentId, note.body, note.status, by.email]);
    if (made.length === 0) return { ok: true, already: true };
    await tx.query("update admin_incidents set status = $2, resolved_at = case when $2 = 'resolved' then coalesce(resolved_at, now()) end where id = $1", [incidentId, note.status]);
    await logAdmin(tx, by, { action: "incident_noted", targetKind: "incident", targetId: incidentId, reason: short(note.body), detail: { from: incident.status, to: note.status } });
    return { ok: true };
  });
}
