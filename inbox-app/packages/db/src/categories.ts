import { randomUUID } from "node:crypto";
import { CATEGORY_LIMITS, checkCategoryName, listsCategory, replaceCategory, sameCategory, STARTING_CATEGORIES, type CategoryColor, type CategorySource, type Rule } from "@app/core";
import type { Db, Queryable } from "./db";
import { noteRuleReason } from "./rule-history";

/** The user's list of sender categories: reading it, and adding, renaming, merging and deleting. */

export type Category = { id: string; name: string; description: string | null; color: CategoryColor; position: number };
/** Something the user can fix. The message is shown as it is. */
export class CategoryError extends Error {
  constructor(message: string, public status: 400 | 404 | 409 = 400) {
    super(message);
  }
}

const toCategory = (row: any): Category => ({ id: row.id, name: row.name, description: row.description, color: row.color, position: row.position });

/** Changes to the list, and to rules that name a category, happen one at a time per account. */
export const lockCategories = (tx: Queryable, accountId: string) => tx.query("select pg_advisory_xact_lock(hashtext($1))", [`categories:${accountId}`]);

/** Create the starting list the first time it is needed. A list the user emptied stays empty. */
export async function ensureCategories(db: Db, accountId: string): Promise<void> {
  if ((await db.query("select 1 from sender_category_settings where mail_account_id = $1", [accountId])).length > 0) return;
  await db.tx(async (tx) => {
    const first = await tx.query("insert into sender_category_settings (mail_account_id) values ($1) on conflict do nothing returning mail_account_id", [accountId]);
    if (first.length === 0) return;
    for (const [position, category] of STARTING_CATEGORIES.entries()) {
      await tx.query(
        "insert into sender_categories (id, mail_account_id, name, description, color, position) values ($1, $2, $3, $4, $5, $6) on conflict do nothing",
        [`cat_${randomUUID()}`, accountId, category.name, category.description, category.color, position],
      );
    }
  });
}

export async function listCategories(db: Queryable, accountId: string): Promise<Category[]> {
  return (await db.query("select * from sender_categories where mail_account_id = $1 order by position, lower(name)", [accountId])).map(toCategory);
}

export async function getCategory(db: Queryable, accountId: string, id: string): Promise<Category | null> {
  const [row] = await db.query("select * from sender_categories where mail_account_id = $1 and id = $2", [accountId, id]);
  return row ? toCategory(row) : null;
}

export async function findCategory(db: Queryable, accountId: string, name: string): Promise<Category | null> {
  const [row] = await db.query("select * from sender_categories where mail_account_id = $1 and lower(name) = lower($2)", [accountId, name.trim()]);
  return row ? toCategory(row) : null;
}

type LogEntry = { kind: string; senderId?: string; senderEmail?: string; before?: string | null; after?: string | null; source?: CategorySource; ruleName?: string | null; runId?: string | null; actionId?: string | null; previous?: unknown; affected?: number };
export async function logCategoryChange(tx: Queryable, accountId: string, entry: LogEntry): Promise<void> {
  await tx.query(
    `insert into sender_category_history (mail_account_id, kind, sender_id, sender_email, before_name, after_name, source, rule_name, run_id, action_id, previous, affected)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      accountId, entry.kind, entry.senderId ?? null, entry.senderEmail ?? null, entry.before ?? null, entry.after ?? null, entry.source ?? "user", entry.ruleName ?? null,
      entry.runId ?? null, entry.actionId ?? null, entry.previous === undefined ? null : JSON.stringify(entry.previous), entry.affected ?? null,
    ],
  );
}

const taken = (name: string) => new CategoryError(`You already have a category called “${name}”. Merge the two instead, or choose another name.`, 409);

const cleanName = (raw: string) => {
  const checked = checkCategoryName(raw);
  if (!checked.ok) throw new CategoryError(checked.error);
  return checked.name;
};
const cleanDescription = (raw: string | null | undefined) => raw?.replace(/\s+/g, " ").trim().slice(0, CATEGORY_LIMITS.description) || null;

export async function createCategory(db: Db, accountId: string, input: { name: string; description?: string | null; color?: CategoryColor }): Promise<Category> {
  const name = cleanName(input.name);
  await ensureCategories(db, accountId);
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const all = await listCategories(tx, accountId);
    if (all.some((category) => sameCategory(category.name, name))) throw taken(name);
    if (all.length >= CATEGORY_LIMITS.perAccount) throw new CategoryError(`You can have up to ${CATEGORY_LIMITS.perAccount} categories.`, 409);
    const [row] = await tx.query(
      "insert into sender_categories (id, mail_account_id, name, description, color, position) values ($1, $2, $3, $4, $5, $6) returning *",
      [`cat_${randomUUID()}`, accountId, name, cleanDescription(input.description), input.color ?? "grey", Math.max(-1, ...all.map((category) => category.position)) + 1],
    );
    await logCategoryChange(tx, accountId, { kind: "created", after: name });
    return toCategory(row);
  });
}

export type CategoryUse = { id: string; name: string; enabled: boolean; asCondition: boolean; asAction: boolean };

/** Rules that pick emails by this category, or put senders in it. */
export async function rulesUsingCategory(db: Queryable, accountId: string, name: string): Promise<CategoryUse[]> {
  const rows = await db.query<{ id: string; name: string; enabled: boolean; conditions: Rule["conditions"]; actions: Rule["actions"] }>(
    "select id, name, enabled, conditions, actions from rules where mail_account_id = $1 order by position, created_at",
    [accountId],
  );
  return rows
    .map((row) => ({
      id: row.id, name: row.name, enabled: row.enabled,
      asCondition: listsCategory(row.conditions?.category, name),
      asAction: (row.actions ?? []).some((action) => action.type === "set_category" && sameCategory(action.params?.category ?? "", name)),
    }))
    .filter((use) => use.asCondition || use.asAction);
}

/**
 * Point everything that names a category at another name: rule conditions,
 * "set category" actions, and such actions already waiting to run. Returns
 * how many rules changed; `reason` goes into their history. Must run in the transaction that changes the list.
 */
async function renameInRules(tx: Queryable, accountId: string, from: string, to: string, reason: string): Promise<number> {
  await noteRuleReason(tx, reason);
  const rows = await tx.query<{ id: string; conditions: Rule["conditions"]; actions: Rule["actions"] }>("select id, conditions, actions from rules where mail_account_id = $1 for update", [accountId]);
  let changed = 0;
  for (const row of rows) {
    const inCondition = listsCategory(row.conditions?.category, from);
    const inAction = (row.actions ?? []).some((action) => action.type === "set_category" && sameCategory(action.params?.category ?? "", from));
    if (!inCondition && !inAction) continue;
    const conditions = inCondition ? { ...row.conditions, category: replaceCategory(row.conditions.category!, from, to) } : row.conditions;
    const actions = (row.actions ?? []).map((action) =>
      action.type === "set_category" && sameCategory(action.params?.category ?? "", from) ? { ...action, params: { ...action.params, category: to } } : action,
    );
    await tx.query("update rules set conditions = $2, actions = $3 where id = $1", [row.id, JSON.stringify(conditions), JSON.stringify(actions)]);
    changed++;
  }
  await tx.query(
    `update actions_log a set params = a.params || jsonb_build_object('category', $3::text) from decisions d
     where d.id = a.decision_id and d.mail_account_id = $1 and a.type = 'set_category' and lower(trim(a.params->>'category')) = lower($2)
       and a.status in ('awaiting_approval', 'scheduled', 'pending')`,
    [accountId, from, to],
  );
  return changed;
}

/** Change a category's name, description or colour. A new name is carried into every rule that uses the old one, in the same transaction. */
export async function updateCategory(db: Db, accountId: string, id: string, patch: { name?: string; description?: string | null; color?: CategoryColor }): Promise<{ category: Category; rulesUpdated: number }> {
  const name = patch.name === undefined ? undefined : cleanName(patch.name);
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const all = await listCategories(tx, accountId);
    const current = all.find((category) => category.id === id);
    if (!current) throw new CategoryError("That category no longer exists.", 404);
    if (name && all.some((category) => category.id !== id && sameCategory(category.name, name))) throw taken(name);
    const [row] = await tx.query(
      "update sender_categories set name = $2, description = $3, color = $4, updated_at = now() where id = $1 returning *",
      [id, name ?? current.name, patch.description === undefined ? current.description : cleanDescription(patch.description), patch.color ?? current.color],
    );
    let rulesUpdated = 0;
    if (name && name !== current.name) {
      rulesUpdated = await renameInRules(tx, accountId, current.name, name, `Category “${current.name}” was renamed to “${name}”`);
      await logCategoryChange(tx, accountId, { kind: "renamed", before: current.name, after: name, affected: rulesUpdated });
    } else await logCategoryChange(tx, accountId, { kind: "edited", after: current.name });
    return { category: toCategory(row), rulesUpdated };
  });
}

/** Move every sender of one category into another and delete the first. Who chose each sender's category is kept, and rules follow. */
export async function mergeCategories(db: Db, accountId: string, fromId: string, intoId: string): Promise<{ senders: number; rulesUpdated: number; into: Category }> {
  if (fromId === intoId) throw new CategoryError("Choose a different category to merge into.");
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const all = await listCategories(tx, accountId);
    const from = all.find((category) => category.id === fromId);
    const into = all.find((category) => category.id === intoId);
    if (!from || !into) throw new CategoryError("That category no longer exists.", 404);
    const moved = await tx.query("update sender_category_assignments set category_id = $2 where category_id = $1 returning sender_id", [fromId, intoId]);
    // A suggestion for a sender who is already in the target says nothing new; the rest follow.
    await tx.query("update sender_category_suggestions set category_id = $2 where category_id = $1", [fromId, intoId]);
    await tx.query(
      `update sender_category_suggestions s set status = 'outdated', decided_at = now()
       where s.category_id = $1 and s.status = 'open' and exists (select 1 from sender_category_assignments a where a.sender_id = s.sender_id and a.category_id = $1)`,
      [intoId],
    );
    const rulesUpdated = await renameInRules(tx, accountId, from.name, into.name, `Category “${from.name}” was merged into “${into.name}”`);
    await tx.query("delete from sender_categories where id = $1", [fromId]);
    await logCategoryChange(tx, accountId, { kind: "merged", before: from.name, after: into.name, affected: moved.length });
    return { senders: moved.length, rulesUpdated, into };
  });
}

/**
 * Delete a category; its senders become uncategorised. Refused while a rule
 * uses it: dropping the name from a rule's conditions could make that rule
 * match far more mail than the user meant.
 */
export async function deleteCategory(db: Db, accountId: string, id: string): Promise<{ senders: number }> {
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const current = await getCategory(tx, accountId, id);
    if (!current) throw new CategoryError("That category no longer exists.", 404);
    const uses = await rulesUsingCategory(tx, accountId, current.name);
    if (uses.length > 0) {
      const names = uses.slice(0, 3).map((use) => `“${use.name}”`).join(", ");
      throw new CategoryError(`${uses.length === 1 ? `The rule ${names} uses` : `${uses.length} rules use`} this category${uses.length === 1 ? "" : ` (${names}${uses.length > 3 ? ", …" : ""})`}. Change ${uses.length === 1 ? "it" : "them"} first, or merge this category into another.`, 409);
    }
    const [{ n }] = (await tx.query<{ n: number }>("select count(*)::int as n from sender_category_assignments where category_id = $1", [id])) as [{ n: number }];
    await tx.query("delete from sender_categories where id = $1", [id]);
    await logCategoryChange(tx, accountId, { kind: "deleted", before: current.name, affected: n });
    return { senders: n };
  });
}

export type CategorySettings = { autoNew: boolean };

export async function getCategorySettings(db: Queryable, accountId: string): Promise<CategorySettings> {
  const [row] = await db.query("select auto_new from sender_category_settings where mail_account_id = $1", [accountId]);
  return { autoNew: row?.auto_new ?? false };
}

/** Turning it on covers senders first seen from now on; the ones already there are sorted by a run the user starts. */
export async function setAutoCategorise(db: Db, accountId: string, on: boolean): Promise<void> {
  await ensureCategories(db, accountId);
  await db.query(
    `update sender_category_settings set auto_new_since = case when $2 and not auto_new then now() when $2 then auto_new_since end, auto_new = $2, updated_at = now()
     where mail_account_id = $1`,
    [accountId, on],
  );
}
