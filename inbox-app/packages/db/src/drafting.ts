import { randomUUID } from "node:crypto";
import { EMPTY_PROFILE, FACT_LIMITS, REPLY_LIMITS, type Fact, type SavedReply, type WritingProfile } from "@app/core";
import type { Db, Queryable } from "./db";

/**
 * The writing profile, saved replies and facts of one account. Every function
 * takes the account id and never reaches another account's rows: an id from
 * elsewhere is simply not found.
 */

// ---- profile ---------------------------------------------------------------

export type StoredProfile = WritingProfile & { updatedAt: Date | null };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

function rowToProfile(row: any): StoredProfile {
  return {
    enabled: row.enabled, yourName: row.your_name, company: row.company, greeting: row.greeting, signOff: row.sign_off,
    formality: row.formality, length: row.length, languages: row.languages ?? [], neverSay: row.never_say, about: row.about,
    signature: row.signature, learnedStyle: row.learned_style, updatedAt: row.updated_at,
  };
}

/** The saved profile, or the defaults when the user has not saved one. */
export async function getWritingProfile(db: Queryable, accountId: string): Promise<StoredProfile> {
  const rows = await db.query("select * from writing_profiles where mail_account_id = $1", [accountId]);
  return rows[0] ? rowToProfile(rows[0]) : { ...EMPTY_PROFILE, updatedAt: null };
}

/** Save the given fields; fields left out keep their value. Empty text is stored as "not set". */
export async function saveWritingProfile(db: Queryable, accountId: string, patch: Partial<WritingProfile>): Promise<StoredProfile> {
  const current = await getWritingProfile(db, accountId);
  const next: WritingProfile = { ...current, ...patch };
  const rows = await db.query(
    `insert into writing_profiles (mail_account_id, enabled, your_name, company, greeting, sign_off, formality, length, languages, never_say, about, signature, learned_style)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     on conflict (mail_account_id) do update set enabled = excluded.enabled, your_name = excluded.your_name, company = excluded.company,
       greeting = excluded.greeting, sign_off = excluded.sign_off, formality = excluded.formality, length = excluded.length, languages = excluded.languages,
       never_say = excluded.never_say, about = excluded.about, signature = excluded.signature, learned_style = excluded.learned_style, updated_at = now()
     returning *`,
    [
      accountId, next.enabled, text(next.yourName), text(next.company), text(next.greeting), text(next.signOff), next.formality, next.length,
      [...new Set(next.languages.map((language) => language.trim()).filter(Boolean))], text(next.neverSay), text(next.about), text(next.signature), text(next.learnedStyle),
    ],
  );
  return rowToProfile(rows[0]);
}

// ---- saved replies ---------------------------------------------------------

export type SavedReplyRow = SavedReply & {
  position: number;
  archivedAt: Date | null;
  updatedAt: Date;
  /** Drafts the app wrote with this reply supplied. */
  draftUses: number;
  /** Times the user inserted it by hand. */
  manualUses: number;
  lastUsedAt: Date | null;
};
export type SavedReplyInput = { title: string; body: string; tags?: string[]; useWhen?: string | null };

const REPLY_COLUMNS = `r.*,
  (select count(*)::int from draft_context_items i where i.kind = 'reply' and i.item_id = r.id) as draft_uses,
  (select max(u.created_at) from draft_context_items i join draft_context_uses u on u.id = i.use_id where i.kind = 'reply' and i.item_id = r.id) as last_used_at`;

function rowToReply(row: any): SavedReplyRow {
  return {
    id: row.id, title: row.title, body: row.body, tags: row.tags ?? [], useWhen: row.use_when, position: row.position, archivedAt: row.archived_at,
    updatedAt: row.updated_at, draftUses: row.draft_uses ?? 0, manualUses: row.manual_uses ?? 0, lastUsedAt: row.last_used_at ?? null,
  };
}

const cleanTags = (tags: string[] | undefined) =>
  [...new Set((tags ?? []).map((tag) => tag.trim().toLowerCase().replace(/^#/, "")).filter(Boolean))].slice(0, REPLY_LIMITS.tags);

/**
 * Saved replies in the user's order. `query` matches title, text, tags and the
 * "use when" note, ignoring case. Archived replies are left out unless asked for.
 */
export async function listSavedReplies(db: Queryable, accountId: string, opts: { query?: string; archived?: "exclude" | "only" | "include" } = {}): Promise<SavedReplyRow[]> {
  const where = ["r.mail_account_id = $1"];
  const args: unknown[] = [accountId];
  if ((opts.archived ?? "exclude") === "exclude") where.push("r.archived_at is null");
  if (opts.archived === "only") where.push("r.archived_at is not null");
  const query = opts.query?.trim();
  if (query) {
    args.push(`%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    where.push(`(r.title ilike $2 or r.body ilike $2 or coalesce(r.use_when, '') ilike $2 or array_to_string(r.tags, ' ') ilike $2)`);
  }
  const rows = await db.query(`select ${REPLY_COLUMNS} from saved_replies r where ${where.join(" and ")} order by r.position, r.created_at, r.id`, args);
  return rows.map(rowToReply);
}

export async function getSavedReply(db: Queryable, accountId: string, id: string): Promise<SavedReplyRow | null> {
  const rows = await db.query(`select ${REPLY_COLUMNS} from saved_replies r where r.id = $1 and r.mail_account_id = $2`, [id, accountId]);
  return rows[0] ? rowToReply(rows[0]) : null;
}

export class DraftingLimitError extends Error {}

/** Add a reply at the end of the list. Throws DraftingLimitError at the per-account limit. */
export async function createSavedReply(db: Queryable, accountId: string, input: SavedReplyInput): Promise<SavedReplyRow> {
  const [{ n, next }] = await db.query<{ n: number; next: number }>(
    "select count(*)::int as n, coalesce(max(position), -1)::int + 1 as next from saved_replies where mail_account_id = $1",
    [accountId],
  ) as [{ n: number; next: number }];
  if (n >= REPLY_LIMITS.perAccount) throw new DraftingLimitError(`You can keep up to ${REPLY_LIMITS.perAccount} saved replies. Remove one you no longer use first.`);
  const id = `reply_${randomUUID()}`;
  await db.query("insert into saved_replies (id, mail_account_id, title, body, tags, use_when, position) values ($1,$2,$3,$4,$5,$6,$7)", [
    id, accountId, input.title.trim(), input.body.trim(), cleanTags(input.tags), text(input.useWhen), next,
  ]);
  return (await getSavedReply(db, accountId, id))!;
}

export async function updateSavedReply(db: Queryable, accountId: string, id: string, input: SavedReplyInput): Promise<SavedReplyRow | null> {
  const rows = await db.query(
    "update saved_replies set title = $3, body = $4, tags = $5, use_when = $6, updated_at = now() where id = $1 and mail_account_id = $2 returning id",
    [id, accountId, input.title.trim(), input.body.trim(), cleanTags(input.tags), text(input.useWhen)],
  );
  return rows.length ? getSavedReply(db, accountId, id) : null;
}

/** Archive (true) or bring back (false). An archived reply is never offered or supplied to a draft. */
export async function setSavedReplyArchived(db: Queryable, accountId: string, id: string, archived: boolean): Promise<boolean> {
  const rows = await db.query(
    "update saved_replies set archived_at = case when $3 then coalesce(archived_at, now()) else null end, updated_at = now() where id = $1 and mail_account_id = $2 returning id",
    [id, accountId, archived],
  );
  return rows.length > 0;
}

/** Remove for good. Only an archived reply can be deleted, so one press never loses text. */
export async function deleteSavedReply(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from saved_replies where id = $1 and mail_account_id = $2 and archived_at is not null returning id", [id, accountId])).length > 0;
}

/** A copy placed right after the original, titled "… (copy)". */
export async function duplicateSavedReply(db: Db, accountId: string, id: string): Promise<SavedReplyRow | null> {
  const original = await getSavedReply(db, accountId, id);
  if (!original) return null;
  const copy = await createSavedReply(db, accountId, {
    title: `${original.title.slice(0, REPLY_LIMITS.title - 7)} (copy)`, body: original.body, tags: original.tags, useWhen: original.useWhen,
  });
  const order = (await listSavedReplies(db, accountId, { archived: "include" })).map((reply) => reply.id).filter((replyId) => replyId !== copy.id);
  order.splice(order.indexOf(id) + 1, 0, copy.id);
  await reorderSavedReplies(db, accountId, order);
  return getSavedReply(db, accountId, copy.id);
}

/**
 * Put the replies in the given order. Ids that are not this account's are
 * ignored; replies not named keep their relative order after the named ones.
 */
export async function reorderSavedReplies(db: Db, accountId: string, ids: string[]): Promise<void> {
  await db.tx(async (tx) => {
    const mine = (await tx.query<{ id: string }>("select id from saved_replies where mail_account_id = $1 order by position, created_at, id for update", [accountId])).map((row) => row.id);
    const named = [...new Set(ids)].filter((id) => mine.includes(id));
    const order = [...named, ...mine.filter((id) => !named.includes(id))];
    for (const [position, id] of order.entries()) await tx.query("update saved_replies set position = $2 where id = $1", [id, position]);
  });
}

/** The user inserted this reply by hand (the composer's "Insert a saved reply"). */
export async function recordSavedReplyInsert(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("update saved_replies set manual_uses = manual_uses + 1 where id = $1 and mail_account_id = $2 and archived_at is null returning id", [id, accountId])).length > 0;
}

// ---- facts -----------------------------------------------------------------

export type FactRow = Fact & { position: number; updatedAt: Date; draftUses: number; lastUsedAt: Date | null };
export type FactInput = { title: string; body: string; onlyIfAsked?: boolean };

const FACT_COLUMNS = `f.*,
  (select count(*)::int from draft_context_items i where i.kind = 'fact' and i.item_id = f.id) as draft_uses,
  (select max(u.created_at) from draft_context_items i join draft_context_uses u on u.id = i.use_id where i.kind = 'fact' and i.item_id = f.id) as last_used_at`;

const rowToFact = (row: any): FactRow => ({
  id: row.id, title: row.title, body: row.body, onlyIfAsked: row.only_if_asked, position: row.position, updatedAt: row.updated_at,
  draftUses: row.draft_uses ?? 0, lastUsedAt: row.last_used_at ?? null,
});

export async function listFacts(db: Queryable, accountId: string): Promise<FactRow[]> {
  return (await db.query(`select ${FACT_COLUMNS} from drafting_facts f where f.mail_account_id = $1 order by f.position, f.created_at, f.id`, [accountId])).map(rowToFact);
}

export async function getFact(db: Queryable, accountId: string, id: string): Promise<FactRow | null> {
  const rows = await db.query(`select ${FACT_COLUMNS} from drafting_facts f where f.id = $1 and f.mail_account_id = $2`, [id, accountId]);
  return rows[0] ? rowToFact(rows[0]) : null;
}

export async function createFact(db: Queryable, accountId: string, input: FactInput): Promise<FactRow> {
  const [{ n, next }] = await db.query<{ n: number; next: number }>(
    "select count(*)::int as n, coalesce(max(position), -1)::int + 1 as next from drafting_facts where mail_account_id = $1",
    [accountId],
  ) as [{ n: number; next: number }];
  if (n >= FACT_LIMITS.perAccount) throw new DraftingLimitError(`You can keep up to ${FACT_LIMITS.perAccount} facts. Remove one first.`);
  const id = `fact_${randomUUID()}`;
  await db.query("insert into drafting_facts (id, mail_account_id, title, body, only_if_asked, position) values ($1,$2,$3,$4,$5,$6)", [
    id, accountId, input.title.trim(), input.body.trim(), input.onlyIfAsked ?? false, next,
  ]);
  return (await getFact(db, accountId, id))!;
}

export async function updateFact(db: Queryable, accountId: string, id: string, input: FactInput): Promise<FactRow | null> {
  const rows = await db.query(
    "update drafting_facts set title = $3, body = $4, only_if_asked = $5, updated_at = now() where id = $1 and mail_account_id = $2 returning id",
    [id, accountId, input.title.trim(), input.body.trim(), input.onlyIfAsked ?? false],
  );
  return rows.length ? getFact(db, accountId, id) : null;
}

export async function deleteFact(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from drafting_facts where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

/** What the worker needs to build a draft's context: the profile and everything that may be supplied. */
export async function loadDraftingLibrary(db: Queryable, accountId: string): Promise<{ profile: WritingProfile; replies: SavedReply[]; facts: Fact[] }> {
  const profile = await getWritingProfile(db, accountId);
  const replies = await db.query("select id, title, body, tags, use_when from saved_replies where mail_account_id = $1 and archived_at is null order by position, created_at, id", [accountId]);
  const facts = await db.query("select id, title, body, only_if_asked from drafting_facts where mail_account_id = $1 order by position, created_at, id", [accountId]);
  return {
    profile,
    replies: replies.map((row) => ({ id: row.id, title: row.title, body: row.body, tags: row.tags ?? [], useWhen: row.use_when })),
    facts: facts.map((row) => ({ id: row.id, title: row.title, body: row.body, onlyIfAsked: row.only_if_asked })),
  };
}
