import { mayReplace, senderDomain, type CategorySource } from "@app/core";
import { CategoryError, findCategory, getCategory, lockCategories, logCategoryChange } from "./categories";
import type { Db, Queryable } from "./db";

/** Which sender is in which category: by hand, by a rule, by the AI. User beats rule beats AI. */

export type Assignment = {
  categoryId: string | null;
  categoryName: string | null;
  source: CategorySource;
  ruleId: string | null;
  confidence: number | null;
  reason: string | null;
  actionId: string | null;
  runId: string | null;
  assignedAt: Date;
};

/** The sender's row, made if this address has never been counted. The id is the one `recordSenderMessage` gives it. */
async function ensureSender(tx: Queryable, accountId: string, email: string): Promise<{ id: string; email: string }> {
  const address = email.trim().toLowerCase();
  const [row] = await tx.query<{ id: string; email: string }>(
    `insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at)
     values ('snd_' || md5($1 || ':' || $2), $1, $2, $3, now(), now())
     on conflict (mail_account_id, email) do update set email = excluded.email returning id, email`,
    [accountId, address, senderDomain(address)],
  );
  return row!;
}

async function currentAssignment(tx: Queryable, senderId: string): Promise<Assignment | null> {
  const [row] = await tx.query(
    `select a.*, c.name from sender_category_assignments a left join sender_categories c on c.id = a.category_id where a.sender_id = $1 for update of a`,
    [senderId],
  );
  if (!row) return null;
  return {
    categoryId: row.category_id, categoryName: row.name, source: row.source, ruleId: row.rule_id, confidence: row.confidence, reason: row.reason,
    actionId: row.action_id, runId: row.run_id, assignedAt: row.assigned_at,
  };
}

const writeAssignment = (tx: Queryable, accountId: string, senderId: string, a: Omit<Assignment, "categoryName" | "assignedAt"> & { assignedAt?: Date | string }) =>
  tx.query(
    `insert into sender_category_assignments (sender_id, mail_account_id, category_id, source, rule_id, confidence, reason, action_id, run_id, assigned_at)
     values ($1,$2,$3,$4,(select id from rules where id = $5),$6,$7,$8,$9,coalesce($10::timestamptz, now()))
     on conflict (sender_id) do update set category_id = excluded.category_id, source = excluded.source, rule_id = excluded.rule_id, confidence = excluded.confidence,
       reason = excluded.reason, action_id = excluded.action_id, run_id = excluded.run_id, assigned_at = excluded.assigned_at`,
    [senderId, accountId, a.categoryId, a.source, a.ruleId, a.confidence, a.reason, a.actionId, a.runId, a.assignedAt ?? null],
  );

/** The category name the rule engine reads for an address, or null. */
export async function senderCategoryName(db: Queryable, accountId: string, email: string): Promise<string | null> {
  const [row] = await db.query<{ name: string }>(
    `select c.name from senders s join sender_category_assignments a on a.sender_id = s.id join sender_categories c on c.id = a.category_id
     where s.mail_account_id = $1 and s.email = $2`,
    [accountId, email.trim().toLowerCase()],
  );
  return row?.name ?? null;
}

/**
 * The user's own choice for one or many senders. `categoryId` null means "no
 * category", which rules and the AI then leave alone. Always wins.
 */
export async function assignByUser(db: Db, accountId: string, senderIds: string[], categoryId: string | null): Promise<{ changed: number; category: string | null }> {
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const category = categoryId ? await getCategory(tx, accountId, categoryId) : null;
    if (categoryId && !category) throw new CategoryError("That category no longer exists.", 404);
    const owned = (await tx.query<{ id: string }>("select id from senders where mail_account_id = $1 and id = any($2) order by id for update", [accountId, senderIds])).map((row) => row.id);
    if (owned.length === 0) throw new CategoryError("Sender not found", 404);
    await tx.query(
      `insert into sender_category_history (mail_account_id, kind, sender_id, sender_email, before_name, after_name, source)
       select $1, case when $3::text is null then 'cleared' else 'set' end, s.id, s.email, c.name, $3, 'user'
       from senders s left join sender_category_assignments a on a.sender_id = s.id left join sender_categories c on c.id = a.category_id
       where s.id = any($2) and (a.sender_id is null or a.source <> 'user' or a.category_id is distinct from $4)`,
      [accountId, owned, category?.name ?? null, categoryId],
    );
    await tx.query(
      `insert into sender_category_assignments (sender_id, mail_account_id, category_id, source) select id, $1, $3, 'user' from unnest($2::text[]) as id
       on conflict (sender_id) do update set category_id = excluded.category_id, source = 'user', rule_id = null, confidence = null, reason = null, action_id = null, run_id = null, assigned_at = now()`,
      [accountId, owned, categoryId],
    );
    await tx.query(
      "update sender_category_suggestions set status = case when category_id = $2 then 'accepted' else 'outdated' end, decided_at = now() where sender_id = any($1) and status = 'open'",
      [owned, categoryId],
    );
    return { changed: owned.length, category: category?.name ?? null };
  });
}

/** Forget what was chosen for these senders, so rules and the AI may sort them again. */
export async function releaseSenders(db: Db, accountId: string, senderIds: string[]): Promise<{ changed: number }> {
  return db.tx(async (tx) => {
    const rows = await tx.query<{ sender_id: string; email: string; name: string | null }>(
      `delete from sender_category_assignments a using senders s
       where s.id = a.sender_id and a.mail_account_id = $1 and a.sender_id = any($2)
       returning a.sender_id, s.email, (select name from sender_categories c where c.id = a.category_id) as name`,
      [accountId, senderIds],
    );
    for (const row of rows) await logCategoryChange(tx, accountId, { kind: "released", senderId: row.sender_id, senderEmail: row.email, before: row.name });
    return { changed: rows.length };
  });
}

export type RuleSetResult = { changed: boolean; note: string; historyId?: string };

/**
 * A rule's "set category" action. Safe to repeat for one `actionId`: the
 * second run finds its own history entry and changes nothing more.
 */
export async function assignByRule(db: Db, input: { accountId: string; email: string; category: string; actionId: string }): Promise<RuleSetResult> {
  const { accountId, actionId } = input;
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const [before] = await tx.query<{ id: string; after_name: string }>("select id, after_name from sender_category_history where action_id = $1 and kind = 'set'", [actionId]);
    if (before) return { changed: true, note: `In “${before.after_name}”`, historyId: before.id };
    const category = await findCategory(tx, accountId, input.category);
    if (!category) throw new Error(`There is no category called “${input.category}”. Add it on the categories screen, or change the rule.`);
    const sender = await ensureSender(tx, accountId, input.email);
    const current = await currentAssignment(tx, sender.id);
    if (current && !mayReplace(current.source, "rule")) return { changed: false, note: current.categoryName ? `You put this sender in “${current.categoryName}” yourself` : "You chose no category for this sender" };
    if (current?.categoryId === category.id && current.source === "rule") return { changed: false, note: `Already in “${category.name}”` };
    const [action] = await tx.query<{ rule_id: string | null; rule_name: string | null }>("select rule_id, rule_name from actions_log where id = $1", [actionId]);
    await writeAssignment(tx, accountId, sender.id, { categoryId: category.id, source: "rule", ruleId: action?.rule_id ?? null, confidence: null, reason: null, actionId, runId: null });
    await tx.query("update sender_category_suggestions set status = 'outdated', decided_at = now() where sender_id = $1 and status = 'open'", [sender.id]);
    await logCategoryChange(tx, accountId, { kind: "set", senderId: sender.id, senderEmail: sender.email, before: current?.categoryName, after: category.name, source: "rule", ruleName: action?.rule_name, actionId, previous: current });
    const [entry] = await tx.query<{ id: string }>("select id from sender_category_history where action_id = $1 and kind = 'set'", [actionId]);
    return { changed: true, note: `Put in “${category.name}”`, historyId: entry!.id };
  });
}

/** Put back what a rule action replaced, unless somebody has changed the sender's category since. */
export async function undoRuleCategory(db: Db, accountId: string, actionId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const [entry] = await tx.query<{ sender_id: string | null; sender_email: string; after_name: string; previous: Assignment | null }>(
      "select sender_id, sender_email, after_name, previous from sender_category_history where mail_account_id = $1 and action_id = $2 and kind = 'set'",
      [accountId, actionId],
    );
    if (!entry?.sender_id) return false;
    const current = await currentAssignment(tx, entry.sender_id);
    if (current?.actionId !== actionId) return false;
    const previous = entry.previous?.categoryId && (await getCategory(tx, accountId, entry.previous.categoryId)) ? entry.previous : null;
    if (previous) await writeAssignment(tx, accountId, entry.sender_id, previous);
    else await tx.query("delete from sender_category_assignments where sender_id = $1", [entry.sender_id]);
    await logCategoryChange(tx, accountId, { kind: "undone", senderId: entry.sender_id, senderEmail: entry.sender_email, before: current.categoryName, after: previous?.categoryName });
    return true;
  });
}

/** The AI's answer for one sender, already confident enough. Never replaces a user's or a rule's choice. */
export async function assignByAi(
  tx: Queryable, input: { accountId: string; senderId: string; categoryId: string; confidence: number; reason: string; runId: string },
): Promise<"assigned" | "kept" | "gone"> {
  const category = (await tx.query<{ name: string }>("select name from sender_categories where id = $1 and mail_account_id = $2 for key share", [input.categoryId, input.accountId]))[0];
  const sender = (await tx.query<{ email: string }>("select email from senders where id = $1 and mail_account_id = $2 for update", [input.senderId, input.accountId]))[0];
  if (!category || !sender) return "gone";
  const current = await currentAssignment(tx, input.senderId);
  if (current && !mayReplace(current.source, "ai")) return "kept";
  await writeAssignment(tx, input.accountId, input.senderId, { categoryId: input.categoryId, source: "ai", ruleId: null, confidence: input.confidence, reason: input.reason, actionId: null, runId: input.runId });
  if (current?.categoryId !== input.categoryId) {
    await logCategoryChange(tx, input.accountId, { kind: "set", senderId: input.senderId, senderEmail: sender.email, before: current?.categoryName, after: category.name, source: "ai", runId: input.runId });
  }
  await tx.query("update sender_category_suggestions set status = 'outdated', decided_at = now() where sender_id = $1 and status = 'open'", [input.senderId]);
  return "assigned";
}
