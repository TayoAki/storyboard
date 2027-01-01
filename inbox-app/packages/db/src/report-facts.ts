import { conversationWaits, fileKind, isAutoReply, isListMail, isPublicMailDomain, senderDomain, type FactKind, type Message, type WaitMessage } from "@app/core";
import type { Db, Queryable } from "./db";
import { closesConversation, isAutomatedAddress, ownText } from "./reply-logic";

/**
 * One row of facts per message: times, addresses, sizes and flags. No subject
 * and no text is kept. The primary key is the message, so a message counts
 * once however often it is delivered, processed again or found by a scan; the
 * waits of a conversation are always worked out afresh from all its facts, so
 * they do not depend on the order in which messages became known.
 */

export type ReportFacts = {
  messageId: string; threadId: string; at: Date; outbound: boolean; kind: FactKind; person: string; personName: string | null; domain: string;
  recipients: string[]; ccOnly: boolean; closing: boolean; textChars: number; files: number | null; fileBytes: number | null; fileKinds: string[] | null; fileSizes: number[] | null;
  /** As the mailbox had them when the email was looked at; null when it did not say. */
  read: boolean | null; putAway: boolean | null;
};

const LIST_FOOTER = /\b(unsubscribe|manage (your )?(email )?preferences|view (this email )?in (your )?browser|you are receiving this (email|message) because)\b/i;
const clean = (address: string) => address.trim().toLowerCase();
const MAX_RECIPIENTS = 50;

/** `sentByRule`: a rule sent this on its own, without a person approving it. */
export function factOf(message: Message, ownerEmail: string, sentByRule = false): ReportFacts {
  const owner = clean(ownerEmail);
  const from = clean(message.from.email);
  const to = message.to.map(clean).filter(Boolean);
  const cc = (message.cc ?? []).map(clean).filter(Boolean);
  const others = [...new Set([...to, ...cc])].filter((address) => address !== owner);
  const outbound = message.isOutbound;

  let kind: FactKind = "person";
  // Mail from the owner to nobody else, such as this app's own digests and reports.
  if (outbound ? others.length === 0 : from === owner) kind = "self";
  else if (isAutoReply(message)) kind = "automatic";
  else if (outbound) kind = sentByRule ? "automatic" : "person";
  // A mailing usually comes from a no-reply address too, so the list headers are asked first.
  else if (isListMail(message)) kind = "list";
  else if (isAutomatedAddress(from)) kind = "automatic";
  else if (LIST_FOOTER.test(ownText(message.bodyText))) kind = "list"; // quoted text does not make a person a newsletter

  const files = message.attachments;
  return {
    messageId: message.id, threadId: message.threadId, at: message.receivedAt, outbound, kind,
    person: outbound ? "" : from, personName: outbound ? null : message.from.name?.replace(/\s+/g, " ").trim().slice(0, 200) || null, domain: outbound ? "" : senderDomain(from),
    recipients: outbound ? others.slice(0, MAX_RECIPIENTS) : [], ccOnly: !outbound && cc.includes(owner) && !to.includes(owner),
    // The words are looked at here, once, and only the answer is kept.
    closing: kind === "person" && closesConversation(message.bodyText), textChars: message.bodyText.length,
    files: files ? files.length : null, fileBytes: files ? files.reduce((sum, file) => sum + file.size, 0) : null,
    fileKinds: files ? files.map(fileKind) : null, fileSizes: files ? files.map((file) => Math.round(file.size)) : null,
    read: message.isRead ?? null, putAway: message.isArchived ?? null,
  };
}

/** Messages a rule sent without asking anybody. An answer a person approved is that person's answer. */
export async function sentByRuleAlone(db: Queryable, accountId: string, messageIds: string[]): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await db.query<{ id: string }>(
    `select a.result->>'messageId' as id from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.type in ('reply', 'forward', 'send_lead_email') and not a.asked and a.result->>'messageId' = any($2)`,
    [accountId, messageIds],
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * Store facts and bring the waits of their conversations up to date, in the
 * given transaction. Messages already known change nothing. Returns how many
 * were new. Conversations are locked first, so the message hook and a scan
 * working on the same one take turns and neither misses the other's messages.
 */
export async function storeFacts(tx: Queryable, accountId: string, facts: ReportFacts[]): Promise<number> {
  if (facts.length === 0) return 0;
  const threads = [...new Set(facts.map((fact) => fact.threadId))].sort();
  for (const thread of threads) await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 370))", [`${accountId}:${thread}`]);
  const added = await tx.query<{ thread_id: string }>(
    `insert into mail_facts (mail_account_id, message_id, thread_id, at, outbound, kind, person, person_name, domain, recipients, cc_only, text_chars, files, file_bytes, file_kinds, file_sizes, closing, read, put_away)
     select $1, f.id, f.thread, f.at, f.outbound, f.kind, f.person, f.name, f.domain, array(select jsonb_array_elements_text(f.recipients)), f.cc_only, f.chars, f.files, f.bytes,
       case when f.kinds is null then null else array(select jsonb_array_elements_text(f.kinds)) end, case when f.sizes is null then null else array(select (jsonb_array_elements_text(f.sizes))::bigint) end, f.closing, f.read, f.put_away
     from unnest($2::text[], $3::text[], $4::timestamptz[], $5::boolean[], $6::text[], $7::text[], $8::text[], $9::text[], $10::jsonb[], $11::boolean[], $12::int[], $13::int[], $14::bigint[], $15::jsonb[], $16::jsonb[], $17::boolean[], $18::boolean[], $19::boolean[])
       as f(id, thread, at, outbound, kind, person, name, domain, recipients, cc_only, chars, files, bytes, kinds, sizes, closing, read, put_away)
     on conflict (mail_account_id, message_id) do nothing returning thread_id`,
    [
      accountId, facts.map((f) => f.messageId), facts.map((f) => f.threadId), facts.map((f) => f.at), facts.map((f) => f.outbound), facts.map((f) => f.kind), facts.map((f) => f.person),
      facts.map((f) => f.personName), facts.map((f) => f.domain), facts.map((f) => JSON.stringify(f.recipients)), facts.map((f) => f.ccOnly), facts.map((f) => f.textChars), facts.map((f) => f.files),
      facts.map((f) => f.fileBytes), facts.map((f) => (f.fileKinds ? JSON.stringify(f.fileKinds) : null)), facts.map((f) => (f.fileSizes ? JSON.stringify(f.fileSizes) : null)), facts.map((f) => f.closing), facts.map((f) => f.read), facts.map((f) => f.putAway),
    ],
  );
  const changed = [...new Set(added.map((row) => row.thread_id))];
  if (changed.length > 0) await rebuildWaits(tx, accountId, changed);
  return added.length;
}

/** Work out the waits of these conversations again from their facts. */
export async function rebuildWaits(tx: Queryable, accountId: string, threads: string[]): Promise<void> {
  const rows = await tx.query(
    "select message_id, thread_id, at, outbound, kind, person, recipients, cc_only, closing from mail_facts where mail_account_id = $1 and thread_id = any($2)", [accountId, threads]);
  const byThread = new Map<string, WaitMessage[]>();
  for (const row of rows) {
    // Nobody reads an answer sent to a no-reply address, so it is not somebody's turn there.
    const message: WaitMessage = { id: row.message_id, at: row.at, outbound: row.outbound, kind: row.kind, person: row.person, recipients: (row.recipients as string[]).filter((address) => !isAutomatedAddress(address)), ccOnly: row.cc_only, closing: row.closing };
    byThread.set(row.thread_id, [...(byThread.get(row.thread_id) ?? []), message]);
  }
  const waits = [...byThread].flatMap(([thread, messages]) => conversationWaits(messages, isPublicMailDomain).map((wait) => ({ thread, ...wait })));
  await tx.query("delete from mail_waits where mail_account_id = $1 and thread_id = any($2)", [accountId, threads]);
  if (waits.length === 0) return;
  await tx.query(
    `insert into mail_waits (mail_account_id, thread_id, side, opened_id, opened_at, person, domain, reply_id, replied_at, lapsed)
     select $1, * from unnest($2::text[], $3::text[], $4::text[], $5::timestamptz[], $6::text[], $7::text[], $8::text[], $9::timestamptz[], $10::boolean[])`,
    [
      accountId, waits.map((w) => w.thread), waits.map((w) => w.side), waits.map((w) => w.openedId), waits.map((w) => w.openedAt), waits.map((w) => w.person), waits.map((w) => senderDomain(w.person)),
      waits.map((w) => w.replyId), waits.map((w) => w.repliedAt), waits.map((w) => w.lapsed),
    ],
  );
}

/** Facts for messages just read from the mailbox. Returns how many were new. */
export async function recordMessages(db: Db, account: { id: string; email: string }, messages: Message[], also?: (tx: Queryable, added: number) => Promise<void>): Promise<number> {
  const byRule = await sentByRuleAlone(db, account.id, messages.filter((message) => message.isOutbound).map((message) => message.id));
  const facts = messages.map((message) => factOf(message, account.email, byRule.has(message.id)));
  return db.tx(async (tx) => {
    const added = await storeFacts(tx, account.id, facts);
    await also?.(tx, added);
    return added;
  });
}
