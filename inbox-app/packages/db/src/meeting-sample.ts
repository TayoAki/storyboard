import { randomUUID } from "node:crypto";
import { addDays, wallParts } from "@app/core";
import { createCalendarEvent } from "./calendar-events";
import { calRefuse, getCalendarSettings, type CalResult } from "./calendar-store";
import type { Db } from "./db";
import { addAction, addDecision, addNote, saveAgenda, type Writer } from "./meeting-content";
import { createTemplate, listTemplates, STARTER_TEMPLATES } from "./meeting-templates";
import { addRecordingSample } from "./recording-sample";
import { getAccount } from "./repo";
import { createSandboxStore } from "./sandbox-store";

/**
 * "Fill with sample data" for sandbox mailboxes: a few meetings, what was
 * written in them, and emails with the same people so that preparing a
 * meeting has something to read. Made through the same functions as real data.
 */
export async function addMeetingSamples(db: Db, accountId: string, by: Writer, now = new Date()): Promise<CalResult<{ meetings: number; emails: number }>> {
  const account = await getAccount(db, accountId);
  if (account?.provider !== "sandbox") return calRefuse("Sample data can only be added to a sandbox mailbox.");
  if ((await db.query("select 1 from calendar_events where mail_account_id = $1 and title = 'Shop fitting: Fernhill Books' limit 1", [accountId])).length) {
    // Sample data from before meetings could be recorded gets that part now.
    return (await addRecordingSample(db, accountId, by.id, now)) ? { ok: true, meetings: 1, emails: 0 } : calRefuse("The sample data is already here.");
  }
  const { timezone } = await getCalendarSettings(db, accountId);
  const today = wallParts(now, timezone).day;
  const event = async (title: string, day: number, from: string, to: string, people: string[], extra: { repeat?: string; location?: string } = {}) => {
    const made = await createCalendarEvent(db, accountId, {
      title, description: "", location: extra.location ?? "", allDay: false, startDay: addDays(today, day), startTime: from, endDay: addDays(today, day), endTime: to, timezone, repeat: extra.repeat ?? null, busy: true, people,
    }, "sample");
    return made.ok ? made.id : null;
  };
  const kickoff = await event("First visit: Fernhill Books", -9, "10:00", "11:00", ["nora@fernhill.example"], { location: "Fernhill Books, back room" });
  const next = await event("Shop fitting: Fernhill Books", 1, "14:00", "15:00", ["nora@fernhill.example", "theo@fernhill.example"], { location: "https://meet.google.com/fhb-demo-xyz" });
  await event("Monthly numbers", 2, "09:30", "10:00", ["ivo@ledgerly.example"], { repeat: "FREQ=WEEKLY;INTERVAL=4", location: "Phone" });
  const catchUp = await event("Catch-up with Ivo", -6, "16:00", "16:30", ["ivo@ledgerly.example"], { repeat: "FREQ=WEEKLY" });

  if (kickoff) {
    await addNote(db, accountId, kickoff, "The back room is damp along the north wall. Nora wants oak, not pine.\nThe till has to stay where it is because of the wiring.\nOpening hours: closed on Mondays, so Mondays are best for the work.", by);
    await addDecision(db, accountId, kickoff, "Oak shelves along the long wall, painted ones in the children's corner");
    await addDecision(db, accountId, kickoff, "Work only on Mondays");
    await addAction(db, accountId, kickoff, { text: "Send drawings with measurements", owner: { kind: "us" }, dueOn: addDays(today, -1) });
    await addAction(db, accountId, kickoff, { text: "Ask the landlord about the damp wall", owner: { kind: "person", email: "nora@fernhill.example" }, dueOn: addDays(today, 3) });
  }
  if (next) await saveAgenda(db, accountId, next, { seen: [], items: [{ text: "Walk through the drawings", minutes: 20, done: false }, { text: "Price and payment steps", minutes: 15, done: false }, { text: "Dates", minutes: 10, done: false }] });
  if (catchUp) {
    const first = `${catchUp}~${(await db.query<{ starts_at: Date }>("select starts_at from calendar_events where id = $1", [catchUp]))[0]!.starts_at.toISOString()}`;
    await addNote(db, accountId, first, "Ivo is away the first week of next month. Receipts go in the shared folder from now on.", by);
  }
  if ((await listTemplates(db, accountId)).length === 0) await createTemplate(db, accountId, STARTER_TEMPLATES[0]!);

  const store = createSandboxStore(db, accountId);
  const mail: { thread: string; from: "them" | "owner"; who: string; name: string; days: number; subject: string; body: string }[] = [
    { thread: "a", from: "them", who: "nora@fernhill.example", name: "Nora Vale", days: 8, subject: "Shelves for the shop", body: "Hello,\n\nThank you for coming by. The landlord will look at the damp wall next week. Could you tell me what the oak shelves cost per metre?\n\nWe open the new room on the 20th, so it has to be finished before then.\n\nNora" },
    { thread: "a", from: "owner", who: "nora@fernhill.example", name: "Nora Vale", days: 7, subject: "Re: Shelves for the shop", body: "Hi Nora,\n\nI will send the drawings and a price per metre this week. How many metres of children's books do you have?" },
    { thread: "a", from: "them", who: "nora@fernhill.example", name: "Nora Vale", days: 5, subject: "Re: Shelves for the shop", body: "About twelve metres. Theo does the accounts and will join our call. He would like to pay in three parts. Is that possible?" },
    { thread: "b", from: "them", who: "theo@fernhill.example", name: "Theo Vale", days: 3, subject: "Invoice details", body: "Hello, this is Theo from Fernhill Books. I'll send you our company number before the call. Please put the invoice in the name of Fernhill Books Ltd." },
    { thread: "c", from: "them", who: "ivo@ledgerly.example", name: "Ivo Brandt", days: 4, subject: "Receipts", body: "Two receipts are missing for November: the timber yard and the van. When can you upload them?" },
  ];
  for (const one of mail) {
    const id = `sbx_${randomUUID()}`;
    const own = one.from === "owner";
    await store.insert({
      id, threadId: `sample_meeting_${accountId}_${one.thread}`, kind: own ? "sent" : "inbound", fromName: own ? null : one.name, fromEmail: own ? account.email : one.who, toEmail: own ? one.who : account.email, subject: one.subject, body: one.body, labels: [], archived: false, isRead: true, starred: false,
      authPass: true, createdAt: new Date(now.getTime() - one.days * 86_400_000),
    });
  }
  await addRecordingSample(db, accountId, by.id, now);
  return { ok: true, meetings: 5, emails: mail.length };
}
