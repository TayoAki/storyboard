import { oneClick } from "./sample-headers";
import { randomUUID } from "node:crypto";
import type { SandboxMessage } from "@app/mail";
import type { Db } from "./db";
import type { MailAccount } from "./repo";
import { samplePdf, samplePicture, sampleTable } from "./sample-files";
import { attachToSandboxMessage } from "./sandbox-store";
import {
  CITIES, CUSTOMER_BODIES, CUSTOMER_SUBJECTS, FAMILY, FAMILY_BODIES, FAMILY_SUBJECTS, FOLLOW_UPS, NEWSLETTER_PARAGRAPHS, NEWSLETTERS, OUTBOUND_BODIES,
  OUTBOUND_SUBJECTS, OWNER_REPLIES, PEOPLE, SHOP_ITEMS, SHOPS, SIGN_OFFS, TRAVEL_FIRMS, WORK_ASKS, WORK_DETAILS, WORK_OPENERS, WORK_SUBJECTS, WORK_TOPICS,
  type SamplePerson,
} from "./sandbox-sample-text";

/**
 * Sample mail for a sandbox mailbox, so the mail screen can be tried with a
 * few hundred conversations. The rows are written straight into the sandbox
 * mailbox's table and no event is pushed, so rules never run on them. Only a
 * sandbox account can be filled; a real mailbox is never written to.
 */

export const SAMPLE_THREADS_DEFAULT = 300;
export const SAMPLE_THREADS_MAX = 5000;

/** The sample conversation that comes with files. */
const FILES_AT = 3;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A small seeded generator, so the same seed gives the same mailbox. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Draft = Omit<SandboxMessage, "id" | "threadId" | "createdAt" | "toEmail"> & { toEmail?: string; gap?: number };

const quoteDate = (date: Date) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(date);
const quoted = (previous: { fromName: string | null; fromEmail: string; body: string; createdAt: Date }) =>
  `On ${quoteDate(previous.createdAt)}, ${previous.fromName ? `${previous.fromName} <${previous.fromEmail}>` : previous.fromEmail} wrote:\n${previous.body.split("\n").map((line) => `> ${line}`).join("\n")}`;

/**
 * Builds the messages of `threads` sample conversations for the mailbox of
 * `owner`. Pure: the same `seed`, `now` and `run` give the same messages.
 */
export function buildSampleMail(owner: string, options: { threads?: number; seed?: number; now?: Date; run?: string } = {}): SandboxMessage[] {
  const count = Math.max(1, Math.min(SAMPLE_THREADS_MAX, Math.floor(options.threads ?? SAMPLE_THREADS_DEFAULT)));
  const now = (options.now ?? new Date()).getTime();
  const run = options.run ?? "sample";
  const rand = random(options.seed ?? 20261231);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  const chance = (p: number) => rand() < p;
  const firstName = (person: SamplePerson) => person.name.split(" ")[0]!;
  const out: SandboxMessage[] = [];

  const inbound = (from: SamplePerson, subject: string, body: string, extra: Partial<Draft> = {}): Draft => ({
    kind: "inbound", fromName: from.name, fromEmail: from.email, subject, body, labels: [], archived: false, isRead: true, starred: false, authPass: true, ...extra,
  });
  const outbound = (to: string, subject: string, body: string, extra: Partial<Draft> = {}): Draft => ({
    kind: "sent", fromName: null, fromEmail: owner, toEmail: to, subject, body, labels: [], archived: false, isRead: true, starred: false, authPass: true, ...extra,
  });

  /** Lays a conversation on the timeline and applies the thread-wide state. */
  const emit = (index: number, messages: Draft[], state: { labels?: string[]; archived?: boolean; unread?: boolean; starred?: boolean; ageDays?: number }) => {
    const threadId = `sbx_t_${run}_${index}`;
    // Skewed towards recent mail: most conversations are from the last few weeks. `age` is when the newest message arrived.
    const age = state.ageDays ?? Math.pow(rand(), 2.2) * 80;
    const gaps = messages.map((message, position) => (position === 0 ? 0 : (message.gap ?? (15 + Math.pow(rand(), 2) * 1400) * MINUTE)));
    let at = now - age * DAY - 3 * MINUTE - gaps.reduce((sum, gap) => sum + gap, 0);
    const placed: SandboxMessage[] = [];
    messages.forEach((message, position) => {
      at += gaps[position]!;
      const previous = placed[position - 1];
      const body = previous && message.kind !== "draft" && /^Re:/i.test(message.subject) ? `${message.body}\n\n${quoted(previous)}` : message.body;
      const { gap: _gap, ...rest } = message;
      placed.push({
        ...rest, id: `sbx_${run}_${index}_${position}`, threadId, body, createdAt: new Date(at), toEmail: message.toEmail ?? owner,
        labels: message.kind === "draft" ? [] : [...(state.labels ?? [])], archived: message.kind === "inbound" ? !!state.archived : false,
        inReplyTo: previous && position > 0 ? previous.id : null,
      });
    });
    const lastInbound = [...placed].reverse().find((message) => message.kind === "inbound");
    if (lastInbound && state.unread) lastInbound.isRead = false;
    if (state.starred) (lastInbound ?? placed[placed.length - 1]!).starred = true;
    out.push(...placed);
    return age;
  };

  const work = (index: number) => {
    const person = pick(PEOPLE);
    const topic = pick(WORK_TOPICS);
    const subject = pick(WORK_SUBJECTS).replace("{topic}", topic);
    const opening = `Hello,\n\n${pick(WORK_OPENERS).replace("{topic}", topic)}\n\n${pick(WORK_DETAILS)} ${pick(WORK_DETAILS)}\n\n${pick(WORK_ASKS)}\n\n${pick(SIGN_OFFS)}\n${firstName(person)}`;
    const cc = chance(0.25) ? [pick(PEOPLE).email].filter((address) => address !== person.email) : [];
    const messages: Draft[] = [inbound(person, subject, opening, { cc })];
    const turns = chance(0.45) ? 0 : 1 + Math.floor(rand() * 4);
    for (let turn = 0; turn < turns; turn++) {
      if (turn % 2 === 0) messages.push(outbound(person.email, `Re: ${subject}`, `Hi ${firstName(person)},\n\n${pick(OWNER_REPLIES)}`, { cc }));
      else messages.push(inbound(person, `Re: ${subject}`, `${pick(FOLLOW_UPS)}\n\n${firstName(person)}`, { cc }));
    }
    if (chance(0.06)) messages.push({ ...outbound(person.email, `Re: ${subject}`, `Hi ${firstName(person)},\n\nThanks for this. I need to check one thing before I answer properly`), kind: "draft" });
    const age = Math.pow(rand(), 2.2) * 80;
    emit(index, messages, { labels: chance(0.5) ? ["Work"] : [], ageDays: age, archived: age > 25 && chance(0.6), unread: age < 6 ? chance(0.55) : chance(0.06), starred: chance(0.08) });
  };

  const receipt = (index: number) => {
    const shop = pick(SHOPS);
    const order = 10000 + Math.floor(rand() * 89999);
    const total = (4 + rand() * 180).toFixed(2);
    const body = `Thank you for your order.\n\nOrder ${order}\n${pick(SHOP_ITEMS)}\nTotal paid: £${total}\n\nYou can see this order at https://${shop.domain}/orders/${order}\n\nQuestions? Reply to this email and a person will answer.\n\n${shop.name}`;
    const age = Math.pow(rand(), 1.6) * 80;
    emit(index, [inbound({ name: shop.name, email: `billing@${shop.domain}` }, `Your receipt from ${shop.name} (#${order})`, body)], { labels: ["Receipts"], ageDays: age, archived: chance(0.75), unread: age < 4 && chance(0.3) });
  };

  const newsletter = (index: number) => {
    const letter = pick(NEWSLETTERS);
    const topic = pick(letter.topics);
    const body = `${letter.name}\n\n${pick(NEWSLETTER_PARAGRAPHS)}\n\n${pick(NEWSLETTER_PARAGRAPHS)}\n\nRead it on the web: https://${letter.domain}/issues/${100 + Math.floor(rand() * 200)}\n\nYou get this because you signed up at ${letter.domain}.\nUnsubscribe: https://${letter.domain}/unsubscribe?u=${Math.floor(rand() * 1e6)}`;
    const age = Math.pow(rand(), 1.6) * 80;
    emit(index, [inbound({ name: letter.name, email: `hello@${letter.domain}` }, `${letter.name}: ${topic}`, body, { headers: { "List-Unsubscribe": `<https://${letter.domain}/unsubscribe>`, ...oneClick(letter.domain), "List-Id": `<news.${letter.domain}>`, Precedence: "bulk" } })], {
      labels: ["Newsletter"], ageDays: age, archived: chance(0.5), unread: age < 10 ? chance(0.7) : chance(0.2),
    });
  };

  const travel = (index: number) => {
    const firm = pick(TRAVEL_FIRMS);
    const city = pick(CITIES);
    const reference = Math.floor(rand() * 36 ** 6).toString(36).toUpperCase().padStart(6, "0");
    const body = `Your booking is confirmed.\n\nDestination: ${city}\nReference: ${reference}\nTravellers: ${1 + Math.floor(rand() * 3)}\n\nManage your booking: https://${firm.domain}/trips/${reference}\n\nPlease arrive 30 minutes early and bring this reference with you.\n\n${firm.name}`;
    emit(index, [inbound({ name: firm.name, email: `bookings@${firm.domain}` }, `Your booking to ${city} is confirmed`, body)], { labels: ["Travel"], unread: chance(0.2), starred: chance(0.3), archived: chance(0.3) });
  };

  const family = (index: number) => {
    const person = pick(FAMILY);
    const subject = pick(FAMILY_SUBJECTS);
    const messages: Draft[] = [inbound(person, subject, `${pick(FAMILY_BODIES)}\n\nLove,\n${person.name}`)];
    if (chance(0.6)) messages.push(outbound(person.email, `Re: ${subject}`, "That sounds lovely. Count us in, and tell me what to bring.\n\nx"));
    if (messages.length === 2 && chance(0.5)) messages.push(inbound(person, `Re: ${subject}`, "Just yourselves! See you then."));
    emit(index, messages, { labels: ["Family"], unread: chance(0.3), starred: chance(0.1) });
  };

  const customer = (index: number) => {
    const person = pick(PEOPLE);
    const at = Math.floor(rand() * CUSTOMER_SUBJECTS.length);
    const subject = CUSTOMER_SUBJECTS[at]!;
    const messages: Draft[] = [inbound(person, subject, `Hello,\n\n${CUSTOMER_BODIES[at]}\n\nThank you,\n${person.name}`)];
    if (chance(0.5)) messages.push(outbound(person.email, `Re: ${subject}`, `Hi ${firstName(person)},\n\nThanks for getting in touch, and sorry for the trouble. I have looked into it and it is sorted now. Tell me if anything still looks wrong.`));
    const age = Math.pow(rand(), 2) * 60;
    emit(index, messages, { labels: ["Customers"], ageDays: age, unread: messages.length === 1 && chance(0.6), archived: messages.length === 2 && chance(0.5) });
  };

  const started = (index: number) => {
    const person = pick(PEOPLE);
    const at = Math.floor(rand() * OUTBOUND_SUBJECTS.length);
    const subject = OUTBOUND_SUBJECTS[at]!;
    const messages: Draft[] = [outbound(person.email, subject, `Hi ${firstName(person)},\n\n${OUTBOUND_BODIES[at]}`)];
    if (chance(0.4)) messages.push(inbound(person, `Re: ${subject}`, `Hello,\n\nGood to hear from you. Yes, let us talk. I am free most afternoons next week.\n\n${firstName(person)}`));
    emit(index, messages, { unread: messages.length === 2 && chance(0.5) });
  };

  const draftOnly = (index: number) => {
    const person = pick(PEOPLE);
    emit(index, [{ ...outbound(person.email, `Idea for ${pick(WORK_TOPICS)}`, `Hi ${firstName(person)},\n\nI had a thought on the way home and wanted to write it down before I lose it.`), kind: "draft" }], { ageDays: rand() * 6 });
  };

  /** Two messages that try things a mail screen must not fall for: markup, script links, a link that hides where it goes. */
  const hostile = (index: number) => {
    if (index % 2 === 0) {
      const body = `<h1 style="color:red">Your account is locked</h1>\n<img src="https://tracker.invalid-example.test/pixel.gif" onerror="alert(1)">\n<script>document.location='https://phish.invalid-example.test'</script>\n\nClick here to unlock: javascript:alert(document.cookie)\n\n<a href="https://phish.invalid-example.test/login">https://yourbank.test/login</a>`;
      emit(index, [inbound({ name: "Account Security", email: "security@accounts-verify.test" }, "Action needed: confirm your details (sample of unsafe mail)", body, { authPass: false })], { unread: true, ageDays: 0.4 });
    } else {
      const body = `Hello,\n\nYour parcel could not be delivered. Confirm your address here:\n\nhttps://yourbank.test@parcel-redirect.test/confirm?id=4471\n\nor here: https://northw\u0456nd-studio.test/signin\n\nThis sample shows how links are displayed. The first hides its real destination behind a familiar-looking name, so it is shown as text and cannot be clicked. The second uses a look-alike letter, so its real destination is spelled out beside it.`;
      emit(index, [inbound({ name: "Parcel Desk", email: "notice@parcel-redirect.test" }, "Delivery problem (sample of a misleading link)", body)], { unread: true, ageDays: 1.2 });
    }
  };

  /** A sign-in code to copy from the list, and an email whose files can be looked at (`fillSandboxWithSamples` adds them). */
  const code = (index: number) => {
    const body = "Hello,\n\nYour sign-in code is 418 207\n\nIt works for the next ten minutes. If you did not ask for it, you can ignore this email.\n\nCloudnotes";
    emit(index, [inbound({ name: "Cloudnotes", email: "no-reply@cloudnotes.test" }, "Finish signing in to Cloudnotes", body)], { unread: true, ageDays: 0.01 });
  };
  const withFiles = (index: number) => {
    const body = "Hello,\n\nHere are two pictures from Saturday, the plan for the stall, and what we spent. Tell me which picture you would print large.\n\nThanks,\nOdile";
    emit(index, [inbound({ name: "Odile Marchetti", email: "odile@fieldnotes.test" }, "Pictures and the plan for the market stall", body)], { unread: true, ageDays: 0.06 });
  };

  // The mix, per hundred conversations.
  const mix: [number, (index: number) => void][] = [[38, work], [14, receipt], [16, newsletter], [5, travel], [8, family], [9, customer], [7, started], [3, draftOnly]];
  const wheel = mix.flatMap(([weight, make]) => Array.from({ length: weight }, () => make));
  for (let index = 0; index < count; index++) {
    if (index < 2 && count >= 10) hostile(index);
    else if (index === 2 && count >= 10) code(index);
    else if (index === FILES_AT && count >= 10) withFiles(index);
    else pick(wheel)(index);
  }
  return out;
}

const INSERT = `insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_name, from_email, to_email, subject, body, labels, archived, is_read, starred, auth_pass, created_at, to_emails, cc, headers, in_reply_to)
  select r.id, $1, r."threadId", r.kind, r."fromName", r."fromEmail", r."toEmail", r.subject, r.body, array(select jsonb_array_elements_text(coalesce(r.labels, '[]'))), r.archived, r."isRead", r.starred, r."authPass",
         r."createdAt", null, array(select jsonb_array_elements_text(coalesce(r.cc, '[]'))), coalesce(r.headers, '{}'), r."inReplyTo"
  from jsonb_to_recordset($2::jsonb) as r(id text, "threadId" text, kind text, "fromName" text, "fromEmail" text, "toEmail" text, subject text, body text, labels jsonb, archived boolean,
    "isRead" boolean, starred boolean, "authPass" boolean, "createdAt" timestamptz, cc jsonb, headers jsonb, "inReplyTo" text)`;

export type SampleFill = { ok: true; threads: number; messages: number } | { ok: false; error: string };

/**
 * Adds sample conversations to a sandbox mailbox. Refused for any other kind
 * of account. Each call adds a new set (ids carry a fresh run id), and no
 * event is pushed, so rules do not process the samples.
 */
export async function fillSandboxWithSamples(db: Db, account: MailAccount, options: { threads?: number; seed?: number; now?: Date } = {}): Promise<SampleFill> {
  if (account.provider !== "sandbox") return { ok: false, error: "Sample mail can only be added to a sandbox mailbox." };
  const run = randomUUID().slice(0, 8);
  const messages = buildSampleMail(account.email, { ...options, seed: options.seed ?? Math.floor(Math.random() * 2 ** 31), run });
  await db.tx(async (tx) => {
    for (let start = 0; start < messages.length; start += 500) await tx.query(INSERT, [account.id, JSON.stringify(messages.slice(start, start + 500))]);
    const withFiles = messages.find((message) => message.id === `sbx_${run}_${FILES_AT}_0`);
    if (withFiles && messages.length >= 10) {
      await attachToSandboxMessage(tx, account.id, withFiles.id, [
        { id: "att_0", name: "stall-morning.png", type: "image/png", content: samplePicture(0.1) },
        { id: "att_1", name: "stall-evening.png", type: "image/png", content: samplePicture(0.9) },
        { id: "att_2", name: "stall-plan.pdf", type: "application/pdf", content: samplePdf("Plan for the market stall", ["Two tables along the wall, one in front.", "Set up from 07:30. Open from 09:00 to 15:00.", "Bring: the card reader, string, the blue cloth."]) },
        { id: "att_3", name: "costs.csv", type: "text/csv", content: sampleTable() },
      ]);
    }
  });
  return { ok: true, threads: new Set(messages.map((message) => message.threadId)).size, messages: messages.length };
}
