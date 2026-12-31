import { randomUUID } from "node:crypto";
import { comparePositions, laterPosition, type MailChange, type MailChangePage } from "@app/mail";
import { coldRuleId } from "./cold-email";
import type { Db, Queryable } from "./db";
import { actionDoes, whoMade } from "./learning-match";
import { managedRule } from "./managed-rules";
import type { MailAccount } from "./repo";

/**
 * From a page of mailbox changes to evidence. Nothing here changes a rule:
 * it only records what the user did and which rule, filter or category it says
 * something about. See learning-items.ts for what becomes of it.
 */
export type MessageFacts = { from: string; subject: string; outbound: boolean };
type Finding = { change: MailChange; by: "user" | "unsure"; note: string; facts: MessageFacts | null; about: About | null };
type About = { kind: "rule" | "cold" | "category"; ruleId: string | null; categoryId: string | null; exclude: boolean };
type Lesson = { about: About | null; note: string };

const nothing = (note: string): Lesson => ({ about: null, note });
const REVERSES: Record<string, string> = { add_label: "remove_label", remove_label: "add_label", archive: "unarchive", unarchive: "archive", mark_spam: "unmark_spam", unmark_spam: "mark_spam" };

/** The user took back something: which rule had done it? */
async function takenBack(db: Queryable, accountId: string, change: MailChange): Promise<Lesson> {
  const [action] = await db.query<{ rule_id: string | null; rule_name: string | null; status: string; changed: boolean }>(
    `select a.rule_id, a.rule_name, a.status,
       case when a.type = 'add_to_digest' then coalesce(a.result->>'leftInbox', '') = 'true' else a.inverse is not null end as changed from decisions d join actions_log a on a.decision_id = d.id
     where d.mail_account_id = $1 and d.message_id = $2 and a.undone_at is null and a.status in ('applied', 'executing', 'pending', 'failed') and ${actionDoes("$3::text", "$4::text")}
     order by (a.status = 'applied' and a.inverse is not null) desc, a.position limit 1`,
    [accountId, change.messageId, REVERSES[change.op], change.label?.trim().toLowerCase() ?? null],
  );
  if (!action) return nothing("No rule had done this, so there is nothing to learn from it");
  if (!action.rule_id) return nothing("The rule that did this no longer exists");
  if (action.status !== "applied") return nothing(`“${action.rule_name}” was still working on this email, so it is not clear what this means`);
  if (!action.changed) return nothing("It was already like this before the rule ran, so the rule is not to blame");
  const managed = managedRule(accountId, action.rule_id);
  if (managed?.kind === "blocked") return nothing("This sender is blocked. Unblock them on the Senders screen to change that");
  if (managed?.kind === "domains") return nothing("This sender’s domain is blocked. Trust the address, or unblock the domain, under Security");
  const what = change.op === "remove_label" ? "took off the label it had added" : change.op === "unmark_spam" ? "took it out of spam" : "moved it back to the inbox";
  return { about: { kind: managed?.kind === "cold" ? "cold" : "rule", ruleId: action.rule_id, categoryId: null, exclude: true }, note: `“${action.rule_name}” was wrong here: you ${what}` };
}

/** The user added a label by hand: is it one a rule, the cold-email filter or a category stands for? */
async function addedByHand(db: Queryable, account: MailAccount, change: MailChange, facts: MessageFacts | null): Promise<Lesson> {
  const label = change.label?.trim().toLowerCase() ?? "";
  const rules = await db.query<{ id: string; name: string; matched: boolean; on_thread: boolean }>(
    `select r.id, r.name,
       exists (select 1 from decisions d join decision_matches m on m.decision_id = d.id where d.mail_account_id = $1 and d.message_id = $3 and m.rule_id = r.id) as matched,
       exists (select 1 from decisions d join actions_log a on a.decision_id = d.id where d.mail_account_id = $1 and d.thread_id = $4 and a.rule_id = r.id and a.status = 'applied' and ${actionDoes("'add_label'", "$2::text")}) as on_thread
     from rules r where r.mail_account_id = $1 and r.enabled and exists (
       select 1 from jsonb_array_elements(r.actions) x where (x->>'type' = 'label' and lower(trim(x->'params'->>'label')) = $2) or (x->>'type' = 'move_folder' and lower(trim(x->'params'->>'folder')) = $2))
     order by r.position, r.created_at`,
    [account.id, label, change.messageId, change.threadId],
  );
  const [category] = await db.query<{ id: string; name: string }>("select id, name from sender_categories where mail_account_id = $1 and lower(name) = $2", [account.id, label]);
  if (rules.length === 0 && !category) return nothing("None of your rules adds this label");
  if (!facts) return nothing("The email could not be read, so it is not clear who sent it");
  if (facts.outbound || facts.from === account.email.toLowerCase()) return nothing("You sent this email yourself, and rules only look at mail you receive");
  if (rules.length > 1) return nothing(`More than one rule adds this label (${rules.map((rule) => `“${rule.name}”`).join(", ")}), so it is not clear which one should have`);
  const rule = rules[0];
  if (!rule) {
    const [now] = await db.query<{ category_id: string | null }>("select a.category_id from senders s join sender_category_assignments a on a.sender_id = s.id where s.mail_account_id = $1 and s.email = $2", [account.id, facts.from]);
    if (now?.category_id === category!.id) return nothing(`The sender is already in the category “${category!.name}”`);
    return { about: { kind: "category", ruleId: null, categoryId: category!.id, exclude: false }, note: `You gave this email the name of your category “${category!.name}”` };
  }
  if (rule.matched) return nothing(`“${rule.name}” had already matched this email`);
  if (rule.on_thread) return nothing(`“${rule.name}” had already labelled this conversation`);
  if (managedRule(account.id, rule.id)?.kind === "blocked") return nothing("Senders are blocked on the Senders screen, not by a label");
  if (managedRule(account.id, rule.id)?.kind === "domains") return nothing("Domains are blocked under Security, not by a label");
  return { about: { kind: rule.id === coldRuleId(account.id) ? "cold" : "rule", ruleId: rule.id, categoryId: null, exclude: false }, note: `“${rule.name}” should have matched: you added its label yourself` };
}

/** What the app already knows about a message. */
export async function knownFacts(db: Queryable, accountId: string, messageIds: string[]): Promise<Map<string, MessageFacts>> {
  const rows = await db.query("select message_id, from_email, subject, reason from decisions where mail_account_id = $1 and message_id = any($2)", [accountId, messageIds]);
  return new Map(rows.map((row) => [row.message_id, { from: String(row.from_email).toLowerCase(), subject: row.subject, outbound: row.reason === "Sent by the account owner" }]));
}

export type PageResult = { recorded: number; own: number; moved: boolean };

/**
 * Work through one page of changes. Judging happens first, on records read
 * after the page was fetched; then everything is written in one transaction
 * that also moves the position. The transaction starts by checking that the
 * position is still where the page began, so a page counts exactly once,
 * whatever is retried, crashes or runs side by side.
 *
 * `lookUp` reads a message the app has no record of. It may return null.
 */
export async function recordChanges(db: Db, account: MailAccount, since: string, page: MailChangePage, lookUp: (messageId: string) => Promise<MessageFacts | null>): Promise<PageResult> {
  const findings: Finding[] = [];
  let own = 0;
  const facts = await knownFacts(db, account.id, [...new Set(page.changes.map((change) => change.messageId))]);
  const looked = new Set<string>();
  for (const change of page.changes) {
    const maker = await whoMade(db, account.id, change);
    if (maker.by === "app") {
      own++;
      continue;
    }
    // Reading a message costs a request at the provider, so a very large page is only looked up in part.
    if (!facts.has(change.messageId) && !looked.has(change.messageId) && looked.size < 50) {
      looked.add(change.messageId);
      const found = await lookUp(change.messageId);
      if (found) facts.set(change.messageId, found);
    }
    const about = facts.get(change.messageId) ?? null;
    let lesson: Lesson;
    if (maker.by === "unsure") lesson = nothing(maker.why);
    else if (change.op === "add_label") lesson = await addedByHand(db, account, change, about);
    else if (change.op === "archive") lesson = nothing("You archived this yourself. Archiving says you are done with an email, not that a rule was wrong");
    else if (change.op === "mark_spam") lesson = nothing("You marked this as spam yourself. Your mail service learns from that");
    else lesson = await takenBack(db, account.id, change);
    findings.push({ change, by: maker.by, note: lesson.note, facts: about, about: about && !about.outbound ? lesson.about : null });
  }

  return db.tx(async (tx) => {
    const [watch] = await tx.query("select position from mailbox_watch where mail_account_id = $1 and enabled for update", [account.id]);
    if (!watch || watch.position !== since) return { recorded: 0, own: 0, moved: false };
    let recorded = 0;
    for (const finding of findings) if (await writeFinding(tx, account.id, finding)) recorded++;
    // Whoever changed it back, the user's earlier change no longer stands. Order comes from the mailbox itself.
    for (const change of page.changes) await settleReversal(tx, account.id, change);
    await tx.query(
      "update mailbox_watch set position = $2, checked_at = now(), own_changes = own_changes + $3, error = null, failing_since = null where mail_account_id = $1",
      [account.id, laterPosition(since, page.position), own],
    );
    return { recorded, own, moved: comparePositions(page.position, since) > 0 };
  });
}

async function writeFinding(tx: Queryable, accountId: string, { change, by, note, facts, about }: Finding): Promise<boolean> {
  let itemId: string | null = null;
  if (about && facts) {
    const [item] = await tx.query<{ id: string }>(
      `insert into learning_items (id, mail_account_id, kind, rule_id, category_id, sender_email, exclude)
       select $1, $2, $3, $4, $5, $6, $7 where ($4::text is null or exists (select 1 from rules where id = $4)) and ($5::text is null or exists (select 1 from sender_categories where id = $5))
       on conflict (mail_account_id, kind, coalesce(rule_id, ''), coalesce(category_id, ''), sender_email, exclude) do update set sender_email = excluded.sender_email returning id`,
      [`lrn_${randomUUID()}`, accountId, about.kind, about.ruleId, about.categoryId, facts.from, about.exclude],
    );
    itemId = item?.id ?? null;
  }
  const rows = await tx.query(
    `insert into mailbox_changes (mail_account_id, position, message_id, thread_id, op, label, made_by, note, from_email, subject, item_id, counts, changed_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict do nothing returning id`,
    [accountId, change.position, change.messageId, change.threadId, change.op, change.label ?? null, by, note, facts?.from ?? null, facts?.subject.slice(0, 500) ?? null, itemId, itemId !== null, change.at ?? null],
  );
  return rows.length > 0;
}

const settleReversal = (tx: Queryable, accountId: string, change: MailChange) =>
  tx.query(
    `update mailbox_changes set counts = false, reversed_at = now()
     where mail_account_id = $1 and message_id = $2 and op = $3 and coalesce(lower(label), '') = coalesce(lower($4::text), '') and position::numeric < $5::numeric and reversed_at is null and made_by = 'user'`,
    [accountId, change.messageId, REVERSES[change.op], change.label ?? null, change.position],
  );

/** Changes are kept for 90 days, the same time the suggestions look back. */
export async function forgetOldChanges(db: Queryable, accountId: string): Promise<void> {
  await db.query("delete from mailbox_changes where mail_account_id = $1 and seen_at < now() - interval '90 days'", [accountId]);
}
