import { randomUUID } from "node:crypto";
import { senderMatches } from "@app/core";
import type { Db, Queryable } from "./db";

export type PatternField = "from" | "subject";
export type PatternRow = {
  id: string;
  ruleId: string;
  field: PatternField;
  value: string;
  /** True: the rule never matches these emails. False: it always does. */
  exclude: boolean;
  /** user: typed by hand. approved / rejected: an accepted suggestion. */
  source: "user" | "approved" | "rejected";
  createdAt: Date;
};

export type PatternSuggestion = {
  ruleId: string;
  field: "from";
  value: string;
  exclude: boolean;
  /** How many emails support the suggestion. */
  count: number;
  lastSeen: Date;
};

/** A sender needs this many AI matches the user kept before "always match" is suggested. */
export const INCLUDE_THRESHOLD = 3;
/** A sender needs this many AI matches the user rejected or undid before "never match" is suggested. */
export const EXCLUDE_THRESHOLD = 2;

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const DOMAIN = /^@[a-z0-9.-]+\.[a-z]{2,}$/;

/** Clean a pattern value, or say in plain words why it cannot be used. */
export function normalizePatternValue(field: PatternField, raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim().replace(/\s+/g, " ");
  if (field === "from") {
    const sender = value.toLowerCase();
    if (ADDRESS.test(sender) || DOMAIN.test(sender)) return { ok: true, value: sender };
    return { ok: false, error: "Enter a full address like name@example.com, or a whole domain like @example.com." };
  }
  if (value.length < 3) return { ok: false, error: "Enter at least 3 characters of the subject." };
  if (value.length > 200) return { ok: false, error: "Keep the subject text under 200 characters." };
  if (/[,|]/.test(value)) return { ok: false, error: "Leave out commas and | characters. Add one pattern per phrase." };
  return { ok: true, value };
}

const toPattern = (row: any): PatternRow => ({
  id: row.id, ruleId: row.rule_id, field: row.field, value: row.value, exclude: row.exclude, source: row.source, createdAt: row.created_at,
});

export async function listRulePatterns(db: Queryable, accountId: string, ruleId: string): Promise<PatternRow[]> {
  const rows = await db.query("select * from sender_patterns where mail_account_id = $1 and rule_id = $2 order by created_at desc, value", [accountId, ruleId]);
  return rows.map(toPattern);
}

/**
 * Add a pattern to a rule of this account. Adding the same field and value
 * again replaces the earlier pattern, so a sender is never both included and
 * excluded. Returns null when the rule is not in this account.
 * `value` must already be normalised with normalizePatternValue.
 */
export async function addPattern(
  db: Queryable,
  accountId: string,
  input: { ruleId: string; field: PatternField; value: string; exclude: boolean; source?: PatternRow["source"] },
): Promise<PatternRow | null> {
  const rows = await db.query(
    `insert into sender_patterns (id, mail_account_id, rule_id, field, value, exclude, source)
     select $1, r.mail_account_id, r.id, $4, $5, $6, $7 from rules r where r.id = $3 and r.mail_account_id = $2
     on conflict (rule_id, field, value) do update set exclude = excluded.exclude, source = excluded.source, created_at = now()
     returning *`,
    [`pat_${randomUUID()}`, accountId, input.ruleId, input.field, input.value, input.exclude, input.source ?? "user"],
  );
  return rows[0] ? toPattern(rows[0]) : null;
}

export async function removePattern(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from sender_patterns where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

/** What happened to one sender's emails that the AI matched to one rule. */
export type SenderHistory = {
  ruleId: string;
  sender: string;
  /** Emails where an action ran or was approved, and nothing was rejected or undone. */
  kept: number;
  /** Emails where an action was rejected or undone. */
  refused: number;
  lastSeen: Date;
};

/**
 * Only decisions the AI made count: a fixed condition or an existing pattern
 * needs no further learning. Looks back 90 days.
 */
export async function senderHistory(db: Queryable, accountId: string, ruleId?: string): Promise<SenderHistory[]> {
  const rows = await db.query(
    `select rule_id, sender, count(*) filter (where refused)::int as refused,
       count(*) filter (where kept and not refused)::int as kept, max(created_at) as last_seen
     from (
       select d.rule_id, lower(d.from_email) as sender, d.created_at,
         exists (select 1 from actions_log a where a.decision_id = d.id and a.status in ('rejected', 'undone')) as refused,
         exists (select 1 from actions_log a where a.decision_id = d.id and (a.status = 'applied' or (a.asked and a.status not in ('awaiting_approval', 'rejected')))) as kept
       from decisions d
       where d.mail_account_id = $1 and d.source = 'model' and d.rule_id is not null
         and ($2::text is null or d.rule_id = $2) and d.created_at >= now() - interval '90 days'
     ) history
     group by rule_id, sender`,
    [accountId, ruleId ?? null],
  );
  return rows.map((row) => ({ ruleId: row.rule_id, sender: row.sender, kept: row.kept, refused: row.refused, lastSeen: row.last_seen }));
}

type Known = { ruleId: string; field: string; value: string; exclude: boolean };

/**
 * Turn history into suggestions. Pure, so the thresholds are easy to test.
 * - Refused EXCLUDE_THRESHOLD times or more: suggest "never match". This wins
 *   over kept matches, because acting wrongly costs more than asking the AI again.
 * - Otherwise kept INCLUDE_THRESHOLD times or more: suggest "always match".
 * - Nothing is suggested for a sender an existing sender pattern of that rule
 *   already covers, or for a suggestion the user dismissed.
 */
export function suggestionsFromHistory(history: SenderHistory[], patterns: Known[], dismissed: Known[] = []): PatternSuggestion[] {
  const suggestions: PatternSuggestion[] = [];
  for (const entry of history) {
    const exclude = entry.refused >= EXCLUDE_THRESHOLD;
    if (!exclude && entry.kept < INCLUDE_THRESHOLD) continue;
    const covered = patterns.some((pattern) => pattern.ruleId === entry.ruleId && pattern.field === "from" && senderMatches(pattern.value, entry.sender));
    if (covered) continue;
    const wasDismissed = dismissed.some((d) => d.ruleId === entry.ruleId && d.field === "from" && d.value === entry.sender && d.exclude === exclude);
    if (wasDismissed) continue;
    suggestions.push({ ruleId: entry.ruleId, field: "from", value: entry.sender, exclude, count: exclude ? entry.refused : entry.kept, lastSeen: entry.lastSeen });
  }
  return suggestions.sort((a, b) => Number(b.exclude) - Number(a.exclude) || b.count - a.count || a.value.localeCompare(b.value));
}

/** Suggested patterns for one rule, or for every rule of the account. */
export async function suggestPatterns(db: Queryable, accountId: string, ruleId?: string): Promise<PatternSuggestion[]> {
  const scope = [accountId, ruleId ?? null];
  // One after another, not in parallel: inside a transaction they share a single connection.
  const history = await senderHistory(db, accountId, ruleId);
  const patterns = await db.query("select rule_id, field, value, exclude from sender_patterns where mail_account_id = $1 and ($2::text is null or rule_id = $2)", scope);
  const dismissed = await db.query("select rule_id, field, value, exclude from pattern_suggestion_dismissals where mail_account_id = $1 and ($2::text is null or rule_id = $2)", scope);
  const known = (rows: any[]): Known[] => rows.map((row) => ({ ruleId: row.rule_id, field: row.field, value: row.value, exclude: row.exclude }));
  return suggestionsFromHistory(history, known(patterns), known(dismissed));
}

type SuggestionRef = { ruleId: string; value: string; exclude: boolean };

const findSuggestion = async (db: Queryable, accountId: string, ref: SuggestionRef) =>
  (await suggestPatterns(db, accountId, ref.ruleId)).find((s) => s.value === ref.value.trim().toLowerCase() && s.exclude === ref.exclude) ?? null;

/**
 * Add a suggested pattern. Only a suggestion the history still supports can
 * be accepted, so this cannot be used to add arbitrary patterns.
 */
export async function acceptSuggestion(db: Db, accountId: string, ref: SuggestionRef): Promise<PatternRow | null> {
  return db.tx(async (tx) => {
    const suggestion = await findSuggestion(tx, accountId, ref);
    if (!suggestion) return null;
    return addPattern(tx, accountId, { ruleId: suggestion.ruleId, field: "from", value: suggestion.value, exclude: suggestion.exclude, source: suggestion.exclude ? "rejected" : "approved" });
  });
}

/** Stop offering a suggestion. Returns false when there is no such suggestion. */
export async function dismissSuggestion(db: Db, accountId: string, ref: SuggestionRef): Promise<boolean> {
  return db.tx(async (tx) => {
    const suggestion = await findSuggestion(tx, accountId, ref);
    if (!suggestion) return false;
    await tx.query(
      "insert into pattern_suggestion_dismissals (mail_account_id, rule_id, field, value, exclude) values ($1, $2, 'from', $3, $4) on conflict do nothing",
      [accountId, suggestion.ruleId, suggestion.value, suggestion.exclude],
    );
    return true;
  });
}
