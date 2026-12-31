import { randomUUID } from "node:crypto";
import { MEETING_LIMITS, plainAddress, plainLine } from "@app/core";
import { calRefuse, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";

/** Agenda templates, and the few settings of the meetings area. */

export type MeetingTemplate = { id: string; name: string; about: string; items: { text: string; minutes: number | null }[]; updatedAt: Date };
export type TemplateInput = { name: string; about: string; items: { text: string; minutes: number | null }[] };
const toTemplate = (row: any): MeetingTemplate => ({ id: row.id, name: row.name, about: row.about, items: row.items, updatedAt: row.updated_at });
const TEMPLATE_NOT_FOUND = "That template was not found.";

/** Starting points offered on the templates screen. Nothing is stored until one is chosen. */
export const STARTER_TEMPLATES: TemplateInput[] = [
  { name: "First call with a customer", about: "Find out what they need before you talk about price.", items: [{ text: "Who is on the call", minutes: 5 }, { text: "What they want to change, and why now", minutes: 15 }, { text: "What has been tried", minutes: 5 }, { text: "Budget and dates", minutes: 5 }, { text: "What happens next, and who does it", minutes: 5 }] },
  { name: "One to one", about: "A regular talk with one person.", items: [{ text: "How are things", minutes: 5 }, { text: "What they want to talk about", minutes: 15 }, { text: "What is in the way", minutes: 5 }, { text: "What we said last time", minutes: 5 }] },
  { name: "Project check-in", about: "Short, and the same every time.", items: [{ text: "Done since last time", minutes: 5 }, { text: "Next, and by when", minutes: 10 }, { text: "Risks", minutes: 5 }, { text: "Decisions we need", minutes: 10 }] },
];

export async function listTemplates(db: Queryable, accountId: string): Promise<MeetingTemplate[]> {
  return (await db.query("select * from meeting_templates where mail_account_id = $1 order by lower(name), id", [accountId])).map(toTemplate);
}
export async function getTemplate(db: Queryable, accountId: string, id: string): Promise<MeetingTemplate | null> {
  const [row] = await db.query("select * from meeting_templates where mail_account_id = $1 and id = $2", [accountId, id]);
  return row ? toTemplate(row) : null;
}
function ready(input: TemplateInput): CalResult<{ value: TemplateInput }> {
  const name = plainLine(input.name, MEETING_LIMITS.templateName);
  if (!name) return calRefuse("Give the template a name.");
  const items = input.items.map((item) => ({ text: plainLine(item.text, MEETING_LIMITS.line), minutes: item.minutes })).filter((item) => item.text);
  if (items.length === 0) return calRefuse("Add at least one point.");
  if (items.length > MEETING_LIMITS.agendaItems) return calRefuse(`A template can have up to ${MEETING_LIMITS.agendaItems} points.`);
  if (items.some((item) => item.minutes !== null && !(Number.isInteger(item.minutes) && item.minutes >= 1 && item.minutes <= 480))) return calRefuse("Minutes must be from 1 to 480.");
  return { ok: true, value: { name, about: plainLine(input.about, 300), items } };
}
export async function createTemplate(db: Db, accountId: string, input: TemplateInput): Promise<CalResult<{ id: string }>> {
  const checked = ready(input);
  if (!checked.ok) return checked;
  const { name, about, items } = checked.value;
  const id = `mtt_${randomUUID()}`;
  const rows = await db.query(
    "insert into meeting_templates (id, mail_account_id, name, about, items) select $1, $2, $3, $4, $5 where (select count(*) from meeting_templates where mail_account_id = $2) < $6 returning id",
    [id, accountId, name, about, JSON.stringify(items), MEETING_LIMITS.templates],
  );
  return rows.length ? { ok: true, id } : calRefuse(`You can have up to ${MEETING_LIMITS.templates} templates.`);
}
export async function updateTemplate(db: Db, accountId: string, id: string, input: TemplateInput): Promise<CalResult> {
  const checked = ready(input);
  if (!checked.ok) return checked;
  const { name, about, items } = checked.value;
  const rows = await db.query("update meeting_templates set name = $3, about = $4, items = $5, updated_at = now() where mail_account_id = $1 and id = $2 returning id", [accountId, id, name, about, JSON.stringify(items)]);
  return rows.length ? { ok: true } : calRefuse(TEMPLATE_NOT_FOUND);
}
export async function deleteTemplate(db: Db, accountId: string, id: string): Promise<CalResult> {
  return (await db.query("delete from meeting_templates where mail_account_id = $1 and id = $2 returning id", [accountId, id])).length ? { ok: true } : calRefuse(TEMPLATE_NOT_FOUND);
}

export type MeetingSettings = { monthsBack: number; skipPeople: string[] };
export async function getMeetingSettings(db: Queryable, accountId: string): Promise<MeetingSettings> {
  const [row] = await db.query("select months_back, skip_people from meeting_settings where mail_account_id = $1", [accountId]);
  return { monthsBack: row?.months_back ?? 12, skipPeople: row?.skip_people ?? [] };
}
export async function saveMeetingSettings(db: Db, accountId: string, input: MeetingSettings): Promise<CalResult> {
  if (!Number.isInteger(input.monthsBack) || input.monthsBack < 1 || input.monthsBack > 36) return calRefuse("Choose from 1 to 36 months.");
  if (input.skipPeople.length > 200) return calRefuse("That list is too long.");
  const skip: string[] = [];
  for (const typed of input.skipPeople) {
    const entry = typed.trim().toLowerCase();
    if (!entry) continue;
    if (!plainAddress(entry.startsWith("@") ? `x${entry}` : entry)) return calRefuse(`“${plainLine(typed, 80)}” is not an address or an ending like @example.com.`);
    if (!skip.includes(entry)) skip.push(entry);
  }
  await db.query("insert into meeting_settings (mail_account_id, months_back, skip_people) values ($1, $2, $3) on conflict (mail_account_id) do update set months_back = excluded.months_back, skip_people = excluded.skip_people, updated_at = now()", [accountId, input.monthsBack, skip]);
  return { ok: true };
}
export const isSkipped = (email: string, skip: readonly string[]): boolean => skip.some((entry) => (entry.startsWith("@") ? email.toLowerCase().endsWith(entry) : email.toLowerCase() === entry));
