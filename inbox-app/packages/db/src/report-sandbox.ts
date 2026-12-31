import { addDays, localDay, zonedTimeToUtc } from "@app/core";
import { assignByUser } from "./category-assign";
import { ensureCategories, listCategories } from "./categories";
import type { Db } from "./db";
import { rebuildWaits } from "./report-facts";
import { createGoal, listGoals } from "./report-goals";
import { requestReportHistory } from "./report-scan";
import { createSavedReport, listSavedReports } from "./report-saved";
import type { MailAccount } from "./repo";
import { recordSenderMessage } from "./senders";
import { attachToSandboxMessage } from "./sandbox-store";
import { getAccountSettings } from "./settings";

/**
 * Sample mail for the reports, for sandbox accounts only: about seven months
 * of conversations with believable days, hours and response times. It is
 * written into the sandbox mailbox and then read by the ordinary scan, so the
 * reports show what they would show for real mail. The daily inbox counts of
 * the past are made up and marked as such. All names and domains are invented.
 */

export const REPORT_SAMPLE_PREFIX = "sbx_rep_";
const DAYS = 215;

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, chance: (p: number) => next() < p, int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! };
}

/** name, address, conversations a week, how many minutes you usually take, how many they take, category */
const PEOPLE = [
  ["Ines Marlowe", "ines@tidewaterjoinery.example", 2.4, 45, 180, "Customers"], ["Dag Ferreira", "dag@tidewaterjoinery.example", 1.1, 90, 400, "Customers"],
  ["Noor Castellan", "noor@quillandpress.example", 1.8, 120, 60, "Suppliers"], ["Teo Brandvold", "teo@quillandpress.example", 0.7, 300, 900, "Suppliers"],
  ["Wren Achterberg", "wren@orchardlane.example", 1.5, 35, 240, "Customers"], ["Sunniva Pell", "sunniva@orchardlane.example", 0.6, 200, 1500, "Customers"],
  ["Caspian Orr", "caspian@harrowgatelegal.example", 0.8, 600, 1400, "Money"], ["Marisol Tench", "marisol@brightloom.example", 1.6, 70, 90, "Team"],
  ["Ansel Dumont", "ansel@brightloom.example", 1.3, 50, 45, "Team"], ["Petra Quist", "petra@fennmarsh.example", 0.5, 1500, 2600, null],
  ["Lucian Abara", "lucian.abara@gmail.com", 0.6, 700, 500, "Personal"], ["Hedy Winslet-Moor", "hedy@coppermill.example", 0.7, 160, 700, "Customers"],
] as const;
const LISTS = [
  ["The Kerning Letter", "letter@kerningletter.example", 7], ["Harbour Allotments", "news@harbourallotments.example", 14], ["Slow Bread Club", "hello@slowbreadclub.example", 7], ["Small Shop Weekly", "digest@smallshopweekly.example", 7],
  ["Night Trains Monthly", "post@nighttrains.example", 30], ["Loft & Lantern Sale", "offers@loftandlantern.example", 4],
] as const;
const ROBOTS = [["Parcel Heron", "no-reply@parcelheron.example"], ["Tallybook", "notifications@tallybook.example"], ["Doorstep Calendar", "alerts@doorstepcalendar.example"]] as const;
const SUBJECTS = ["The oak samples", "Dates for the fitting", "A question about the second quote", "Proofs for the spring booklet", "Can we move Thursday?", "Notes from the visit", "The invoice from last month", "Photos of the finished room", "Who should come on Monday?", "Changes to the plan"] as const;
const FILES = [["plan.pdf", "application/pdf"], ["quote.pdf", "application/pdf"], ["room.jpg", "image/jpeg"], ["hours.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], ["draft.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]] as const;

type Row = { id: string; thread: string; sent: boolean; name: string | null; from: string; to: string; subject: string; at: Date; archived: boolean; read: boolean; headers: Record<string, string>; body?: string; file?: readonly [string, string]; size?: number };

function build(owner: string, timezone: string, now: Date): Row[] {
  const rng = random(7081);
  const rows: Row[] = [];
  const today = localDay(now, timezone);
  let number = 0;
  // More on weekday mornings, a second hump after lunch, a little in the evening.
  const hour = () => { const r = rng.next(); return r < 0.45 ? rng.int(8, 11) : r < 0.85 ? rng.int(13, 17) : r < 0.95 ? rng.int(18, 22) : rng.int(6, 7); };
  const at = (day: string) => zonedTimeToUtc(day, `${String(hour()).padStart(2, "0")}:${String(rng.int(0, 59)).padStart(2, "0")}`, timezone);
  /** A few are much later than usual, as with real people. */
  const delay = (usual: number) => usual * 60_000 * Math.exp((rng.next() + rng.next() + rng.next() - 1.5) * 1.6) * (rng.chance(0.06) ? 9 : 1);
  for (let back = DAYS; back >= 0; back--) {
    const day = addDays(today, -back);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const pace = weekday === 0 || weekday === 6 ? 0.25 : weekday === 1 || weekday === 2 ? 1.5 : 1;
    for (const [name, email, perWeek, mine, theirs] of PEOPLE) {
      if (!rng.chance((perWeek / 6) * pace)) continue;
      const thread = `${REPORT_SAMPLE_PREFIX}t${number++}`;
      const subject = rng.pick(SUBJECTS);
      let time = at(day).getTime();
      let sent = rng.chance(0.3);
      const length = rng.chance(0.12) ? rng.int(7, 14) : rng.chance(0.06) ? 1 : rng.int(2, 5);
      const ends = rng.chance(0.93);
      for (let part = 0; part < length && time < now.getTime(); part++) {
        const withFile = rng.chance(0.12);
        rows.push({ id: `${thread}_${part}`, thread, sent, name: sent ? null : name, from: sent ? owner : email, to: sent ? email : owner, subject: part ? `Re: ${subject}` : subject, at: new Date(time), archived: back > 6 || rng.chance(0.5), read: back > 2 || rng.chance(0.6), headers: {}, ...(ends && part === length - 1 && part > 0 ? { body: "Thanks, all sorted." } : {}), ...(withFile ? { file: rng.pick(FILES), size: rng.int(2_000, 60_000) } : {}) });
        time += delay(sent ? theirs : mine);
        sent = !sent;
      }
    }
    for (const [name, email, every] of LISTS) if ((back + name.length) % every === 0) rows.push(single(`l${number++}`, name, email, at(day), back, { "List-Id": `<list.${email.split("@")[1]}>`, "List-Unsubscribe": `<https://${email.split("@")[1]}/leave>` }));
    for (const [name, email] of ROBOTS) if (rng.chance(0.35 * pace)) rows.push(single(`r${number++}`, name, email, at(day), back, { "Auto-Submitted": "auto-generated" }));
  }
  return rows.filter((row) => row.at < now);
  function single(id: string, name: string, email: string, time: Date, back: number, headers: Record<string, string>): Row {
    return { id: REPORT_SAMPLE_PREFIX + id, thread: `${REPORT_SAMPLE_PREFIX}t${id}`, sent: false, name, from: email, to: owner, subject: `${name}: this time`, at: time, archived: back > 10 || rng.chance(0.4), read: rng.chance(0.7), headers };
  }
}

const has = async (db: Db, accountId: string) => (await db.query("select 1 from sandbox_messages where mail_account_id = $1 and starts_with(id, $2) limit 1", [accountId, REPORT_SAMPLE_PREFIX + accountId])).length > 0;

export async function fillReportSample(db: Db, account: MailAccount, now = new Date()): Promise<{ ok: true; messages: number } | { ok: false; error: string }> {
  if (account.provider !== "sandbox") return { ok: false, error: "Sample data can only be added to a sandbox mailbox." };
  if (await has(db, account.id)) return { ok: false, error: "The sample data is there already." };
  const { timezone } = await getAccountSettings(db, account.id);
  // Message ids are unique across the whole sandbox, so they carry the account.
  const own = (id: string) => id.replace(REPORT_SAMPLE_PREFIX, `${REPORT_SAMPLE_PREFIX + account.id}_`);
  const rows = build(account.email, timezone, now).map((row) => ({ ...row, id: own(row.id), thread: own(row.thread) }));
  await db.tx(async (tx) => {
    await tx.query(
      `insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_name, from_email, to_email, to_emails, subject, body, labels, archived, is_read, starred, auth_pass, created_at, cc, headers)
       select r.id, $1, r.thread, case when r.sent then 'sent' else 'inbound' end, r.name, r.sender, r.recipient, array[r.recipient], r.subject, r.body, '{}', r.archived, r.sent or r.read, false, true, r.at, '{}', r.headers::jsonb
       from unnest($2::text[], $3::text[], $4::boolean[], $5::text[], $6::text[], $7::text[], $8::text[], $9::boolean[], $10::boolean[], $11::timestamptz[], $12::text[], $13::text[]) as r(id, thread, sent, name, sender, recipient, subject, archived, read, at, headers, body) on conflict do nothing`,
      [account.id, rows.map((r) => r.id), rows.map((r) => r.thread), rows.map((r) => r.sent), rows.map((r) => r.name), rows.map((r) => r.from), rows.map((r) => r.to), rows.map((r) => r.subject), rows.map((r) => r.archived), rows.map((r) => r.read), rows.map((r) => r.at), rows.map((r) => JSON.stringify(r.headers)), rows.map((r) => r.body ?? "Sample email for the reports. Could you have a look?")],
    );
    for (const row of rows) if (row.file) await attachToSandboxMessage(tx, account.id, row.id, [{ id: "f1", name: row.file[0], type: row.file[1], content: Buffer.alloc(row.size!, 46) }]);
  });
  await requestReportHistory(db, account.id, "all", now);
  const rng = random(99);
  const days = Array.from({ length: 120 }, (_, index) => addDays(localDay(now, timezone), index - 120)).filter(() => rng.chance(0.96)); // a few days when nothing was measured
  let size = 64;
  const sizes = days.map(() => (size = Math.max(6, Math.round(size + (rng.next() - 0.54) * 9))));
  await db.query(
    `insert into mail_inbox_days (mail_account_id, day, conversations, unread, sample, measured_at) select $1, d.day, d.n, d.n / 4, true, d.day + interval '4 hours' from unnest($2::date[], $3::int[]) as d(day, n) on conflict do nothing`, [account.id, days, sizes]);
  await sampleCategories(db, account.id, rows);
  if ((await listGoals(db, account.id)).length === 0) {
    await createGoal(db, account.id, { kind: "reply_within", name: "Answer within a day", targetMinutes: 1440, targetPercent: 90, workingHours: false, scope: "everyone", scopeValue: null });
    await createGoal(db, account.id, { kind: "reply_within", name: "Tidewater first", targetMinutes: 60, targetPercent: 60, workingHours: true, scope: "company", scopeValue: "tidewaterjoinery.example" });
    await createGoal(db, account.id, { kind: "inbox_below", name: "A small inbox", targetCount: 50 });
  }
  if ((await listSavedReports(db, account.id)).length === 0) {
    await createSavedReport(db, account.id, { name: "Monday look back", period: "last_week", sections: ["volume", "replies", "waiting", "people", "goals"], schedule: { every: "off", weekday: 1, monthDay: 1, time: "08:00" } });
  }
  return { ok: true, messages: rows.length };
}

async function sampleCategories(db: Db, accountId: string, rows: Row[]): Promise<void> {
  await ensureCategories(db, accountId);
  const categories = await listCategories(db, accountId);
  for (const [name, email, , , , category] of [...PEOPLE, ...LISTS.map(([n, e]) => [n, e, 0, 0, 0, "Newsletters"] as const)]) {
    const last = rows.findLast((row) => row.from === email);
    const target = categories.find((item) => item.name === category);
    if (!last || !target) continue;
    await recordSenderMessage(db, { accountId, messageId: last.id, from: { name, email }, receivedAt: last.at, unsubscribeUrl: null, matched: false, archived: false, neededApproval: false });
    const [sender] = await db.query("select id from senders where mail_account_id = $1 and email = $2", [accountId, email]);
    if (sender) await assignByUser(db, accountId, [sender.id], target.id);
  }
}

/** Take the sample mail out again, with what the reports knew about it. Goals, saved reports and sender categories stay. */
export async function removeReportSample(db: Db, account: MailAccount): Promise<boolean> {
  if (account.provider !== "sandbox" || !(await has(db, account.id))) return false;
  await db.tx(async (tx) => {
    const args = [account.id, REPORT_SAMPLE_PREFIX + account.id];
    await tx.query("select 1 from report_state where mail_account_id = $1 for update", [account.id]);
    await tx.query("delete from sandbox_messages where mail_account_id = $1 and starts_with(id, $2)", args);
    const threads = await tx.query("with gone as (delete from mail_facts where mail_account_id = $1 and starts_with(message_id, $2) returning thread_id) select distinct thread_id from gone", args);
    await tx.query("delete from sender_messages where mail_account_id = $1 and starts_with(message_id, $2)", args);
    await tx.query("delete from mail_inbox_days where mail_account_id = $1 and sample", [account.id]);
    await rebuildWaits(tx, account.id, threads.map((row) => row.thread_id));
  });
  return true;
}
export const hasReportSample = has;
