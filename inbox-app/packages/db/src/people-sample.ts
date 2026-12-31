import { DEFAULT_CLOSING_LINE } from "@app/core";
import type { SandboxMessage } from "@app/mail";
import type { Db, Queryable } from "./db";
import { blockContacts } from "./do-not-contact";
import { makeStages } from "./lead-stages";
import { lockSequences, newId, PeopleError, recordPeopleEvent, recordPeopleMessage } from "./people";
import { createPeopleField, createPeopleTag, savePeopleSegment, setFieldValues, tagPeople } from "./people-manage";
import { createSandboxStore, type MailAccount } from "./repo";
import { createSequence, queueStep, sequenceSteps, setSequenceStatus } from "./sequences";

/** Made-up people, companies, leads and sequences for a sandbox mailbox, with the conversations behind them. Every name is invented and every address uses a reserved domain. */

const DAY = 86_400_000;
const COMPANIES: [string, string, string][] = [
  ["Harrow & Pell", "harrowpell.test", "Architects. Two offices, slow in August."], ["Brightwater Ceramics", "brightwater-ceramics.test", "Tiles and tableware. Orders in spring."], ["Tollgate Cycles", "tollgatecycles.test", ""],
  ["Fennel Street Kitchen", "fennelstreet.test", "Three restaurants, one buyer."], ["Oakhurst Dental", "oakhurst-dental.test", ""], ["Lantern Quay Books", "lanternquay.test", ""], ["Mossfield Vets", "mossfield-vets.test", ""],
  ["Kestrel Joinery", "kestreljoinery.test", "Wants invoices by post."], ["Saltmarsh Studios", "saltmarsh.test", ""], ["Pinder Logistics", "pinderlogistics.test", ""], ["Quillfeather Press", "quillfeather.test", ""], ["Redgate Allotments", "redgate-allotments.test", ""],
];
// name, job title, company (index, or -1 for a private address), topic, days since they were last in touch, how the last email stands
const PEOPLE: [string, string, number, string, number, "they_wait" | "we_wait" | "done"][] = [
  ["Imogen Farr", "Partner", 0, "the reception refit", 1, "they_wait"], ["Tobias Wren", "Project lead", 0, "drawings for floor two", 6, "done"], ["Marta Quill", "Owner", 1, "the spring glaze order", 3, "we_wait"], ["Ellis Nakamura", "Workshop manager", 1, "kiln delivery dates", 19, "done"],
  ["Priyanka Holt", "Buyer", 2, "forty helmets", 2, "they_wait"], ["Gus Aldermoor", "", 2, "the service contract", 44, "we_wait"], ["Noor Castellan", "Head chef", 3, "menus for the new site", 5, "we_wait"], ["Freya Lindqvist", "Operations", 3, "the booking page", 12, "done"],
  ["Dr Anselm Okoro", "Practice owner", 4, "the patient newsletter", 9, "we_wait"], ["Beatriz Sorrel", "Shop manager", 5, "the reading evening", 1, "done"], ["Callum Thwaite", "Events", 5, "poster printing", 71, "done"], ["Yusra Pemberton", "Vet", 6, "reminder cards", 4, "they_wait"],
  ["Rowan Kestrel", "Joiner", 7, "a quote for shelving", 8, "we_wait"], ["Hana Bellweather", "Producer", 8, "the short film titles", 15, "done"], ["Jonah Pinder", "Director", 9, "tracking for parcels", 2, "we_wait"], ["Sunniva Dahl", "Dispatcher", 9, "the depot move", 33, "done"],
  ["Leopold Marsh", "Editor", 10, "the autumn catalogue", 11, "we_wait"], ["Odile Vance", "Publicist", 10, "review copies", 97, "done"], ["Bram Hollis", "Secretary", 11, "the plot map", 26, "done"], ["Tamsin Reyes", "", -1, "a wedding invitation set", 3, "they_wait"],
  ["Kofi Brannigan", "", -1, "restoring an old photo", 7, "we_wait"], ["Lucinda Moss", "", -1, "a family tree poster", 52, "done"], ["Marta Quill", "", -1, "a present for her sister", 40, "done"], ["Edwin Shaw", "", -1, "house signs", 130, "done"],
];
// person, title, stage (index in the starting pipeline), value, source, days ago, trusted, lost reason, next step, due in days
const LEADS: [number, string, number, number | null, string, number, boolean, string | null, string | null, number | null][] = [
  [0, "Reception refit", 3, 18400, "Website form", 38, true, null, "Send the revised offer", 1], [2, "Spring glaze catalogue", 2, 5200, "Website form", 21, true, null, "Call about sizes", 0], [4, "Helmet branding", 1, 3100, "Trade fair", 9, false, null, "Send samples", 3],
  [6, "Menus for the new site", 2, 2650, "Recommendation", 16, false, null, null, null], [8, "Patient newsletter", 1, 4800, "Website form", 12, true, null, "Ask who approves it", -2], [11, "Reminder cards", 0, 900, "Website form", 4, true, null, null, null],
  [12, "Workshop catalogue", 0, null, "Website form", 3, true, null, null, null], [14, "Parcel tracking pages", 3, 26500, "Recommendation", 47, false, null, "Meet the depot team", 5], [16, "Autumn catalogue", 1, 7400, "Trade fair", 19, false, null, null, null],
  [19, "Wedding invitations", 0, 640, "Website form", 2, true, null, null, null], [20, "Photo restoration", 1, 180, "Website form", 8, true, null, null, null], [7, "Booking page", 4, 6900, "Recommendation", 88, false, null, null, null], [9, "Reading evening posters", 4, 420, "Website form", 64, true, null, null, null],
  [13, "Film titles", 4, 3800, "Trade fair", 120, false, null, null, null], [1, "Site hoarding", 5, 5100, "Website form", 75, true, "Too expensive", null, null], [5, "Service leaflets", 5, 1200, "Website form", 58, true, "No answer", null, null],
  [10, "Festival programme", 5, 2300, "Trade fair", 96, false, "Chose someone else", null, null], [15, "Depot signs", 5, null, "Website form", 41, true, "No answer", null, null], [17, "Press kit", 4, 1500, "Recommendation", 140, false, null, null, null],
];
const STAGE_NAMES = ["New", "Contacted", "Talking", "Offer made", "Won", "Lost"];
const slug = (name: string) => name.toLowerCase().replace(/^dr /, "").replace(/ /g, ".");

export type PeopleSample = { people: number; leads: number; sequences: number };

export async function fillPeopleSample(db: Db, account: MailAccount, userId: string | null, now = new Date()): Promise<PeopleSample> {
  if (account.provider !== "sandbox") throw new PeopleError("Sample data can only be added to a sandbox mailbox.", 403);
  const accountId = account.id;
  if ((await db.query("select 1 from contacts where mail_account_id = $1 and source = 'sample' limit 1", [accountId])).length > 0) throw new PeopleError("The sample data is already here.", 409);
  // People who write from a private address have no company.
  await db.query(
    `insert into people_settings (mail_account_id, ignored_domains) values ($1, '{privatemail.example}') on conflict (mail_account_id) do update set ignored_domains = array_append(array_remove(people_settings.ignored_domains, 'privatemail.example'), 'privatemail.example')`, [accountId]);
  const ago = (days: number) => new Date(now.getTime() - days * DAY - 47 * 60_000);
  const store = createSandboxStore(db, accountId);
  const run = newId("x").slice(2, 10);
  const contacts: { id: string; email: string; thread: string; last: SandboxMessage }[] = [];

  for (const [i, [name, title, company, topic, days, state]] of PEOPLE.entries()) {
    const email = `${slug(name)}@${company < 0 ? "privatemail.example" : COMPANIES[company]![1]}`;
    const first = name.split(" ")[0] === "Dr" ? name.split(" ")[1]! : name.split(" ")[0]!;
    const thread = `sbx_t_people_${run}_${i}`;
    const line = (kind: "inbound" | "sent", at: number, body: string, n: number, subject: string): SandboxMessage => ({
      id: `sbx_people_${run}_${i}_${n}`, threadId: thread, kind, fromName: kind === "inbound" ? name : null, fromEmail: kind === "inbound" ? email : account.email, toEmail: kind === "inbound" ? account.email : email, subject, body,
      labels: [], archived: state === "done", isRead: state !== "they_wait" || kind === "sent", starred: false, authPass: true, createdAt: ago(at),
    });
    const subject = topic[0]!.toUpperCase() + topic.slice(1);
    const messages = [
      line("inbound", days + 9 + (i % 5) * 6, `Hello,\n\nI am writing about ${topic}. Could you tell me what you would need from us to begin?\n\n${first}`, 0, subject),
      line("sent", days + 7 + (i % 5) * 5, `Hi ${first},\n\nThanks for asking about ${topic}. A rough idea of the size and the date is enough to start with.`, 1, `Re: ${subject}`),
      line("inbound", days + 3, `Thank you, that helps. We hope to have it settled by the end of the month.\n\n${first}`, 2, `Re: ${subject}`),
    ];
    if (state !== "they_wait") messages.push(line("sent", days, state === "we_wait" ? `Hi ${first},\n\nHere is the plan for ${topic}. Does the second date work for you?` : `Hi ${first},\n\nAll done. Thank you!`, 3, `Re: ${subject}`));
    else messages.push(line("inbound", days, `One more thing about ${topic}: could you send the figures before Friday?\n\n${first}`, 3, `Re: ${subject}`));
    for (const message of messages) {
      await store.insert(message);
      await recordPeopleMessage(db, accountId, account.email, { ...message, from: { name: message.fromName ?? undefined, email: message.fromEmail }, to: [message.toEmail], receivedAt: message.createdAt, isOutbound: message.kind === "sent", cc: [] });
    }
    const last = messages.at(-1)!;
    const [address] = await db.query<{ contact_id: string | null }>("select contact_id from people_addresses where mail_account_id = $1 and email = $2", [accountId, email]);
    let id = address?.contact_id;
    if (!id) { // adding people from mail is switched off
      id = newId("ct");
      await db.query("insert into contacts (id, mail_account_id, name, source) values ($1, $2, $3, 'sample')", [id, accountId, name]);
      await db.query("update people_addresses set contact_id = $3, is_primary = true where mail_account_id = $1 and email = $2", [accountId, email, id]);
    }
    await db.query("update contacts set source = 'sample', name = $2, job_title = nullif($3, ''), phone = $4, created_at = $5 where id = $1", [id, name, title, i % 3 === 0 ? `+44 1632 960${String(100 + i)}` : null, ago(days + 40)]);
    if (state !== "done") {
      await db.query(
        `insert into reply_threads (id, mail_account_id, thread_id, state, contact_email, contact_name, subject, reason, urgency, since, last_message_id, last_message_at, last_inbound_message_id, last_outbound_message_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'normal', $9, $10, $9, $11, $12) on conflict do nothing`,
        [newId("rt"), accountId, thread, state === "they_wait" ? "needs_reply" : "waiting", email, name, `Re: ${subject}`, state === "they_wait" ? "They asked for the figures" : "You wrote last", last.createdAt, last.id, messages[2]!.id, messages[1]!.id]);
    }
    contacts.push({ id, email, thread, last });
  }
  for (const [name, domain, about] of COMPANIES) await db.query("update companies set name = $3, about = nullif($4, ''), source = 'sample' where mail_account_id = $1 and domain = $2", [accountId, domain, name, about]);

  const tag = async (name: string, tone: string, who: number[]) => {
    const [known] = await db.query<{ id: string }>("select id from people_tags where mail_account_id = $1 and lower(name) = lower($2)", [accountId, name]);
    const id = known?.id ?? (await createPeopleTag(db, accountId, { name, tone }));
    await tagPeople(db, accountId, who.map((i) => contacts[i]!.id), id, true);
    return id;
  };
  await tag("Customer", "good", [1, 3, 7, 9, 13, 15, 17]);
  const supplier = await tag("Supplier", "info", [3, 12, 14, 15]);
  await tag("Press", "accent", [16, 17]);
  const fields = await db.query<{ name: string }>("select name from people_fields where mail_account_id = $1 and applies_to = 'contact'", [accountId]);
  if (!fields.some((field) => field.name === "Prefers")) {
    const prefers = await createPeopleField(db, accountId, { name: "Prefers", appliesTo: "contact", type: "choice", options: ["Email", "Phone", "In person"] });
    const birthday = await createPeopleField(db, accountId, { name: "Customer since", appliesTo: "contact", type: "date" });
    for (const [i, value] of [[0, "Phone"], [2, "Email"], [8, "In person"], [14, "Email"]] as const) await setFieldValues(db, accountId, { type: "contact", id: contacts[i]!.id }, { [prefers]: value });
    await setFieldValues(db, accountId, { type: "contact", id: contacts[7]!.id }, { [birthday]: "2024-05-02" });
  }
  await savePeopleSegment(db, accountId, { name: "Gone quiet", filter: { quietDays: 30, minEmails: 2 } }).catch(() => {});
  await savePeopleSegment(db, accountId, { name: "Suppliers", filter: { tags: [supplier] } }).catch(() => {});
  for (const [i, body] of [[0, "Decides together with the landlord. Ask before calling after five."], [2, "Met at the Leeds fair. Wants matte, not gloss."], [14, "Likes short emails with one question in them."]] as const) {
    await db.query("insert into people_notes (id, mail_account_id, contact_id, body, author_user_id, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $6)", [newId("nt"), accountId, contacts[i]!.id, body, userId, ago(6 + i)]);
  }

  const leads = await db.tx((tx) => sampleLeads(tx, accountId, contacts, userId, ago, now));
  const sequences = await sampleSequences(db, accountId, userId, contacts, leads, ago, now);
  return { people: contacts.length, leads: leads.length, sequences };
}

async function sampleLeads(tx: Queryable, accountId: string, contacts: { id: string; email: string }[], userId: string | null, ago: (days: number) => Date, now: Date) {
  await makeStages(tx, accountId);
  const stages = await tx.query<{ id: string; name: string; kind: string }>("select id, name, kind from lead_stages where mail_account_id = $1 order by position", [accountId]);
  // The user may have changed the pipeline: fall back to a stage of the same kind.
  const stageOf = (index: number) => stages.find((stage) => stage.name === STAGE_NAMES[index]) ?? stages.find((stage) => stage.kind === (index === 4 ? "won" : index === 5 ? "lost" : "open"))!;
  const out: { id: string; person: number }[] = [];
  for (const [person, title, stageIndex, value, source, days, trusted, reason, nextStep, dueIn] of LEADS) {
    const id = newId("ld");
    const path = stageIndex === 5 ? [0, 1, 5] : Array.from({ length: stageIndex + 1 }, (_, i) => i);
    const stage = stageOf(stageIndex);
    const lastMove = days * (path.length === 1 ? 1 : 0.3);
    const [lost] = reason ? await tx.query("select id from lead_lost_reasons where mail_account_id = $1 and name = $2", [accountId, reason]) : [];
    await tx.query(
      `insert into leads (id, mail_account_id, contact_id, title, stage_id, stage_since, value_cents, currency, owner_user_id, source, created_by, trusted, trusted_email, next_step, next_step_on, lost_reason_id, closed_at, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'GBP', $8, $9, 'sample', $10, $11, $12, $13, $14, $15, $16, $6)`,
      [id, accountId, contacts[person]!.id, title, stage.id, ago(lastMove), value === null ? null : value * 100, person % 4 === 3 ? null : userId, source, trusted, trusted ? contacts[person]!.email : null, nextStep,
        dueIn === null ? null : new Date(now.getTime() + dueIn * DAY).toISOString().slice(0, 10), lost?.id ?? null, stage.kind === "open" ? null : ago(lastMove), ago(days)]);
    for (const [i, index] of path.entries()) {
      const to = stageOf(index);
      const from = i ? stageOf(path[i - 1]!) : null;
      const at = ago(i === 0 ? days : i === path.length - 1 ? lastMove : days * (1 - i / path.length) );
      await recordPeopleEvent(tx, {
        accountId, contactId: contacts[person]!.id, leadId: id, kind: from ? "stage" : "lead_created", userId: from ? userId : null, at,
        text: from ? `Moved from ${from.name} to ${to.name}${to.kind === "lost" && reason ? `: ${reason}` : ""}` : `Lead came in from ${source.toLowerCase()}`, detail: { to: to.id, toName: to.name, ...(from ? { from: from.id, fromName: from.name } : {}) },
      });
    }
    out.push({ id, person });
  }
  return out;
}

async function sampleSequences(db: Db, accountId: string, userId: string | null, contacts: { id: string; email: string; thread: string }[], leads: { id: string; person: number }[], ago: (days: number) => Date, now: Date): Promise<number> {
  const base = { dailyCap: 10, sendDays: [1, 2, 3, 4, 5], sendFrom: "09:00", sendUntil: "17:00", closingLine: DEFAULT_CLOSING_LINE };
  const taken = await db.query("select 1 from sequences where mail_account_id = $1 and lower(name) in ('after an enquiry', 'after an offer')", [accountId]);
  if (taken.length > 0) return 0;
  const enquiry = await createSequence(db, accountId, {
    ...base, name: "After an enquiry", autoSend: false, steps: [
      { waitHours: 48, mode: "draft", subject: "Did my email reach you, {{first_name}}?", body: "Hi {{first_name}},\n\nI wrote to you about your enquiry. Is there anything you would like to know before we talk?" },
      { waitHours: 96, mode: "draft", subject: "", body: "Hi {{first_name}},\n\nI wondered if this is still on your list at {{company}}. A one-line answer is plenty." },
      { waitHours: 168, mode: "draft", subject: "", body: "Hi {{first_name}},\n\nI will leave it here. If the time comes, just reply to this email." },
    ],
  }, userId);
  await createSequence(db, accountId, { ...base, name: "After an offer", autoSend: true, dailyCap: 5, steps: [{ waitHours: 72, mode: "send", subject: "Any questions about the offer?", body: "Hi {{first_name}},\n\nDid you have a chance to look at the offer? I am happy to change it." }] }, userId);
  await setSequenceStatus(db, accountId, enquiry, "active", userId);
  const steps = await sequenceSteps(db, enquiry);
  // person, status, step they are on, stop code, reason, started days ago
  const rows: [number, string, number, string | null, string | null, number][] = [
    [11, "active", 1, null, null, 1], [12, "active", 2, null, null, 5], [20, "drafted", 2, null, null, 7], [8, "active", 3, null, null, 9], [1, "stopped", 2, "reply", "They replied", 60], [5, "finished", 3, null, null, 50], [15, "stopped", 1, "unsubscribe", "They asked not to be written to", 36],
  ];
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    for (const [person, status, on, code, reason, days] of rows) {
      const id = newId("en");
      const who = contacts[person]!;
      const live = status === "active" || status === "drafted";
      const leadId = leads.find((lead) => lead.person === person)?.id ?? null;
      await tx.query("insert into sequence_enrollments (id, mail_account_id, sequence_id, contact_id, lead_id, email, status, stop_code, reason, next_step_id, position, anchor_at, started_at, ended_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
        [id, accountId, enquiry, who.id, leadId, who.email, status, code, reason, live ? steps[on - 1]!.id : null, on, ago(live ? 1 : days), ago(days), live ? null : ago(days / 2)]);
      const event = (kind: string, text: string, at: Date) => recordPeopleEvent(tx, { accountId, contactId: who.id, leadId, enrollmentId: id, kind, text, at });
      await event("sequence_started", "Started in the sequence “After an enquiry”", ago(days));
      const had = status === "finished" ? 3 : on - 1;
      for (let n = 1; n <= had; n++) {
        const at = ago(days - n * (days / (had + 2)));
        await tx.query("insert into sequence_sends (id, mail_account_id, enrollment_id, step_id, step_number, sequence_version, mode, mode_reason, status, to_email, subject, body, thread_id, created_at, finished_at) values ($1, $2, $3, $4, $5, 1, 'draft', 'This step only makes a draft', 'sent_by_user', $6, $7, $8, $9, $10, $10)",
          [newId("se"), accountId, id, steps[n - 1]!.id, n, who.email, n === 1 ? "Did my email reach you?" : "Re: Did my email reach you?", steps[n - 1]!.body.replace(/\{\{first_name\}\}/g, "there").replace(/\{\{company\}\}/g, "your company"), who.thread, at]);
        await event("step_sent", `You sent step ${n}`, at);
      }
      if (status === "active") await queueStep(tx, accountId, id, new Date(now.getTime() + (person % 5 + 1) * DAY / 2));
      if (status === "drafted") {
        const draftId = `sbx_people_draft_${id}`;
        await tx.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body, is_read) select $1, $2, $3, 'draft', email, $4, 'Re: Did my email reach you?', $5, true from mail_accounts where id = $2", [draftId, accountId, who.thread, who.email, "Hi Kofi,\n\nI wondered if this is still on your list. A one-line answer is plenty."]);
        await tx.query("insert into sequence_sends (id, mail_account_id, enrollment_id, step_id, step_number, sequence_version, mode, mode_reason, status, to_email, subject, body, draft_id, thread_id) values ($1, $2, $3, $4, $5, 1, 'draft', 'This step only makes a draft', 'drafted', $6, 'Re: Did my email reach you?', $7, $8, $9)",
          [newId("se"), accountId, id, steps[on - 1]!.id, on, who.email, "Hi Kofi,\n\nI wondered if this is still on your list. A one-line answer is plenty.", draftId, who.thread]);
        await event("step_drafted", `Draft ready for step ${on}: Re: Did my email reach you?`, ago(0));
      }
      if (code) await event("sequence_stopped", `Left the sequence: ${reason}`, ago(days / 2));
    }
    await blockContacts(tx, accountId, [{ kind: "address", value: contacts[15]!.email }], { source: "unsubscribe", note: "They asked not to be written to" });
    await blockContacts(tx, accountId, [{ kind: "domain", value: "competitor.example" }], { source: "user", note: "A competitor" });
  });
  return 2;
}
