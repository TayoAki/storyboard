import { oneClick } from "./sample-headers";
import { randomUUID } from "node:crypto";
import type { Db } from "./db";
import type { MailAccount } from "./repo";

/**
 * Sample mail for the sandbox mailbox, so inbox cleanup can be tried at a
 * realistic size: a few thousand back-dated conversations of different kinds.
 * Sandbox accounts only. The rows are written straight into the sandbox
 * mailbox with no inbound event, so no rule runs on them.
 *
 * Every sender, company and sentence here is made up for this app.
 */

export const OLD_MAIL_FILL_DEFAULT = 3000;
export const OLD_MAIL_FILL_MAX = 5000;
/** The sandbox is refused more sample mail once it holds this many messages. */
export const OLD_MAIL_MAILBOX_LIMIT = 30_000;

export type OldMailMessage = {
  id: string; threadId: string; kind: "inbound" | "sent"; fromName: string | null; fromEmail: string; toEmail: string; subject: string; body: string;
  labels: string[]; archived: boolean; isRead: boolean; starred: boolean; createdAt: Date; headers: Record<string, string>;
};

/** A small seeded generator, so the same seed gives the same mailbox. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!, chance: (p: number) => next() < p, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) };
}

const NEWSLETTERS = [
  { name: "Harbour Street Coffee", email: "news@harbourstreetcoffee.example", list: "weekly.harbourstreetcoffee.example", topics: ["This week’s roast: a washed lot from the hills", "Brew guide: getting more from a paper filter", "New in the shop: a slower, sweeter espresso", "Why your grinder matters more than your machine"] },
  { name: "The Quiet Ledger", email: "letters@quietledger.example", list: "letters.quietledger.example", topics: ["Five habits that make month-end boring (in a good way)", "What a tidy chart of accounts looks like", "Invoices: the three lines people forget", "A calmer way to chase late payments"] },
  { name: "Trailhead Weekly", email: "hello@trailheadweekly.example", list: "trailheadweekly.example", topics: ["Three ridge walks for a short winter day", "Packing light: what we stopped carrying", "A beginner’s loop with a café at the end", "Reader routes: the best of last month"] },
  { name: "Northlight Books", email: "newsletter@northlightbooks.example", list: "readers.northlightbooks.example", topics: ["Staff picks for long evenings", "New paperbacks out this week", "The shortlist we cannot stop arguing about", "Signed copies: a small batch just arrived"] },
  { name: "Fieldnotes on Product", email: "digest@fieldnotes-product.example", list: "digest.fieldnotes-product.example", topics: ["How small teams decide what not to build", "A roadmap that fits on one page", "Interviewing customers without leading them", "Pricing pages: what we learned from twelve rewrites"] },
  { name: "Greenway Market", email: "offers@greenwaymarket.example", list: "offers.greenwaymarket.example", topics: ["This week’s box: squash, leeks and late apples", "Half price on pantry staples until Sunday", "New growers joining us this month", "Recipes for the vegetables nobody knows how to cook"] },
  { name: "City Cycle Club", email: "rides@citycycleclub.example", list: "members.citycycleclub.example", topics: ["Saturday social ride: route and meeting point", "Workshop night: fixing a puncture properly", "Club kit order closes on Friday", "Ride report: wind, rain and a very good bakery"] },
  { name: "Lumen Design Notes", email: "notes@lumendesign.example", list: "notes.lumendesign.example", topics: ["Type that stays readable at small sizes", "Colour contrast, explained with examples", "The case for fewer components", "Before and after: a settings page"] },
] as const;

const NOTIFIERS = [
  { name: "Buildbay", email: "no-reply@buildbay.example", auto: true, subjects: ["Build #{n} passed on main", "Build #{n} failed on main", "Deploy #{n} finished", "Your weekly build summary"], body: "This is an automatic message from Buildbay. Open the dashboard to see the full log." },
  { name: "Slatebank", email: "alerts@slatebank.example", auto: true, subjects: ["A new sign-in to your account", "Your statement is ready", "A payment left your account (reference {n})", "Your card was used online"], body: "You are receiving this alert because of the notification settings on your account. You do not need to reply." },
  { name: "Daybook Calendar", email: "notifications@daybook.example", auto: true, subjects: ["Reminder: planning call tomorrow at 10:00", "Invitation updated: quarterly review", "You have 3 events this week", "Reminder: dentist on Thursday"], body: "This reminder was sent automatically by Daybook Calendar." },
  { name: "Parcelwise", email: "noreply@parcelwise.example", auto: false, subjects: ["Your parcel {n} is out for delivery", "Your parcel {n} was delivered", "We missed you: parcel {n}", "Your parcel {n} has been dispatched"], body: "Track your parcel with the reference above. This mailbox is not monitored." },
  { name: "Docshelf", email: "updates@docshelf.example", auto: true, subjects: ["Priya commented on “Launch plan”", "Marek shared a folder with you", "3 documents changed while you were away", "Your export is ready to download"], body: "You get these updates because you follow the document. Change what you receive in your settings." },
  { name: "Statuspage for Corelink", email: "system@corelink-status.example", auto: true, subjects: ["Resolved: slow sign-in", "Investigating: delayed email delivery", "Scheduled maintenance on Sunday night", "Monitoring: API errors in one region"], body: "This incident update was sent to everyone subscribed to Corelink status notices." },
] as const;

const SHOPS = [
  { name: "Greenway Market", email: "orders@greenwaymarket.example", subjects: ["Your receipt for order {n}", "Order {n} confirmed"] },
  { name: "Northlight Books", email: "billing@northlightbooks.example", subjects: ["Receipt: order {n}", "Your invoice {n}"] },
  { name: "Railcard Direct", email: "tickets@railcarddirect.example", subjects: ["Your tickets: booking {n}", "Receipt for booking {n}"] },
  { name: "Hosted Shelf", email: "billing@hostedshelf.example", subjects: ["Invoice {n} for your plan", "Payment received, thank you ({n})"] },
] as const;

const PEOPLE = [
  ["Priya Raman", "priya@lanternworks.example"], ["Marek Nowak", "marek@lanternworks.example"], ["Sofia Lindqvist", "sofia.lindqvist@pinefield.example"], ["Tomás Herrera", "tomas@herrera-studio.example"],
  ["Amara Okafor", "amara.okafor@brightquay.example"], ["Jonas Weber", "jonas@weberundsohn.example"], ["Leila Haddad", "leila@haddad-partners.example"], ["Owen Gallagher", "owen.gallagher@pinefield.example"],
  ["Mei Tanaka", "mei@tanaka-print.example"], ["Dara Singh", "dara@brightquay.example"], ["Ingrid Solberg", "ingrid@solberg-arkitekter.example"], ["Rafael Costa", "rafael.costa@lanternworks.example"],
] as const;
const PERSON_SUBJECTS = [
  "Quick question about the proposal", "Notes from today’s call", "Can we move Thursday?", "Draft contract attached", "Feedback on the second version", "Lunch next week?", "Following up on the quote",
  "Photos from the site visit", "Budget for the spring project", "Introduction: you two should talk", "The numbers you asked for", "Thank you for yesterday",
] as const;
const PERSON_BODIES = [
  "Hi, I had a look and have two small questions before we go ahead. Could you call me when you have ten minutes?",
  "Thanks for your time earlier. I have written up what we agreed below; shout if I got anything wrong.",
  "Something has come up on my side. Would the following week work instead? Any morning is fine for me.",
  "Here is the latest version. The main change is on page two, where the dates are now firm.",
  "This is looking good. My only worry is the timeline, which feels tight for a team of three.",
] as const;
const REPLIES = ["Thanks, that works for me. I will send the details over tomorrow.", "Good question. The short answer is yes; I have added a note to the plan.", "Agreed. Let’s keep Thursday and I will book the room."] as const;

const DAY = 86_400_000;

/**
 * `count` conversations ending between two days and about three years before
 * `now`: roughly a third newsletters, a quarter automatic notifications, a
 * tenth receipts, the rest mail from people (some answered, a few starred).
 * A handful are from the last week, so the safety window has something to protect.
 */
export function buildOldMail(count: number, ownerEmail: string, opts: { seed?: number; now?: Date; tag?: string } = {}): OldMailMessage[] {
  const rng = random(opts.seed ?? 20260101);
  const now = (opts.now ?? new Date()).getTime();
  const tag = opts.tag ?? "s";
  const messages: OldMailMessage[] = [];
  const baseRow = { toEmail: ownerEmail, labels: [] as string[], archived: false, starred: false, headers: {} as Record<string, string> };

  for (let index = 0; index < count; index++) {
    const threadId = `sbx_old_${tag}_t${index}`;
    const id = (part: number) => `sbx_old_${tag}_${index}_${part}`;
    // Mostly old: spread over three years, with a thin slice from the last week.
    const ageDays = rng.chance(0.02) ? rng.next() * 6 + 0.1 : rng.chance(0.25) ? 8 + rng.next() * 82 : 90 + rng.next() * 1005;
    const at = new Date(now - ageDays * DAY);
    const number = rng.int(1000, 99999);
    const kind = rng.next();

    if (kind < 0.35) {
      const sender = rng.pick(NEWSLETTERS);
      const topic = rng.pick(sender.topics);
      messages.push({
        ...baseRow, id: id(0), threadId, kind: "inbound", fromName: sender.name, fromEmail: sender.email, subject: `${topic} (issue ${rng.int(12, 240)})`,
        body: `${topic}.\n\nIn this issue of ${sender.name}: a longer read, two short links and what is coming up next.\n\nYou are getting this because you signed up on our website. Unsubscribe any time: https://${sender.list}/unsubscribe`,
        isRead: rng.chance(0.45), labels: rng.chance(0.15) ? ["Newsletter"] : [], createdAt: at,
        headers: { "List-Id": `${sender.name} <${sender.list}>`, "List-Unsubscribe": `<https://${sender.list}/unsubscribe?u=${number}>`, ...oneClick(sender.list), Precedence: "bulk" },
      });
    } else if (kind < 0.6) {
      const sender = rng.pick(NOTIFIERS);
      messages.push({
        ...baseRow, id: id(0), threadId, kind: "inbound", fromName: sender.name, fromEmail: sender.email, subject: rng.pick(sender.subjects).replace("{n}", String(number)),
        body: sender.body, isRead: rng.chance(0.6), archived: rng.chance(0.08), createdAt: at, headers: sender.auto ? { "Auto-Submitted": "auto-generated" } : {},
      });
    } else if (kind < 0.7) {
      const sender = rng.pick(SHOPS);
      messages.push({
        ...baseRow, id: id(0), threadId, kind: "inbound", fromName: sender.name, fromEmail: sender.email, subject: rng.pick(sender.subjects).replace("{n}", String(number)),
        body: `Thank you for your order.\n\nReference: ${number}\nTotal: £${rng.int(4, 180)}.${rng.int(10, 99)}\n\nKeep this email as your receipt.`,
        isRead: rng.chance(0.85), labels: rng.chance(0.5) ? ["Receipts"] : [], createdAt: at,
      });
    } else {
      const [name, email] = rng.pick(PEOPLE);
      const subject = rng.pick(PERSON_SUBJECTS);
      const starred = rng.chance(0.06);
      const answered = rng.chance(0.35);
      const length = answered ? rng.int(2, 4) : 1;
      // The conversation ends at `at`; earlier messages are spaced a few hours apart before it.
      for (let part = 0; part < length; part++) {
        const mine = answered && part % 2 === 1;
        messages.push({
          ...baseRow, id: id(part), threadId, kind: mine ? "sent" : "inbound", fromName: mine ? null : name, fromEmail: mine ? ownerEmail : email, toEmail: mine ? email : ownerEmail,
          subject: part === 0 ? subject : `Re: ${subject}`, body: mine ? rng.pick(REPLIES) : rng.pick(PERSON_BODIES), isRead: mine || rng.chance(0.8), starred: !mine && starred && part === 0,
          labels: rng.chance(0.1) ? ["Team"] : [], createdAt: new Date(at.getTime() - (length - 1 - part) * rng.int(2, 30) * 3_600_000),
        });
      }
    }
  }
  return messages;
}

export type OldMailFillResult = { ok: true; threads: number; messages: number } | { ok: false; error: string };

/**
 * Add `count` sample conversations to a sandbox account's mailbox. Refused
 * for any other kind of account. No inbound event is recorded, so no rule
 * runs on this mail and nothing is sent.
 */
export async function fillSandboxWithOldMail(db: Db, account: MailAccount, opts: { count?: number; seed?: number; now?: Date } = {}): Promise<OldMailFillResult> {
  if (account.provider !== "sandbox") return { ok: false, error: "Sample mail can only be added to a sandbox mailbox." };
  const count = Math.floor(opts.count ?? OLD_MAIL_FILL_DEFAULT);
  if (!Number.isFinite(count) || count < 1 || count > OLD_MAIL_FILL_MAX) return { ok: false, error: `Choose between 1 and ${OLD_MAIL_FILL_MAX.toLocaleString("en-US")} conversations.` };
  const n = (await db.query<{ n: number }>("select count(*)::int as n from sandbox_messages where mail_account_id = $1", [account.id]))[0]!.n;
  if (n >= OLD_MAIL_MAILBOX_LIMIT) return { ok: false, error: "The sandbox mailbox already holds plenty of mail to try this on." };

  const tag = randomUUID().slice(0, 8);
  const rows = buildOldMail(count, account.email, { seed: opts.seed ?? Math.floor(Math.random() * 2 ** 31), now: opts.now, tag });
  await db.tx(async (tx) => {
    for (let start = 0; start < rows.length; start += 1000) {
      const part = rows.slice(start, start + 1000);
      await tx.query(
        `insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_name, from_email, to_email, subject, body, labels, archived, is_read, starred, auth_pass, created_at, to_emails, cc, headers)
         select t.id, $1, t.thread_id, t.kind, t.from_name, t.from_email, t.to_email, t.subject, t.body,
                array(select jsonb_array_elements_text(t.labels::jsonb)), t.archived, t.is_read, t.starred, true, t.created_at, array[t.to_email], '{}', t.headers::jsonb
         from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::boolean[], $12::boolean[], $13::boolean[], $14::timestamptz[], $15::text[])
           as t(id, thread_id, kind, from_name, from_email, to_email, subject, body, labels, archived, is_read, starred, created_at, headers)`,
        [
          account.id, part.map((m) => m.id), part.map((m) => m.threadId), part.map((m) => m.kind), part.map((m) => m.fromName), part.map((m) => m.fromEmail), part.map((m) => m.toEmail),
          part.map((m) => m.subject), part.map((m) => m.body), part.map((m) => JSON.stringify(m.labels)), part.map((m) => m.archived), part.map((m) => m.isRead), part.map((m) => m.starred),
          part.map((m) => m.createdAt), part.map((m) => JSON.stringify(m.headers)),
        ],
      );
    }
  });
  return { ok: true, threads: count, messages: rows.length };
}
