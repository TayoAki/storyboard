import { randomUUID } from "node:crypto";
import { cleanFileName, cleanMediaType, fileProblem, formatBytes, type RuleAction } from "@app/core";
import type { Db, Queryable } from "./db";

/**
 * The user's own files, and which rules attach them to the replies they
 * draft. The link between a rule and a file is made here by the signed-in
 * user and nowhere else: neither the AI nor an email can name a file, and a
 * file only ever goes on a draft, which the user reads and sends themselves.
 * Content is kept in PostgreSQL for now; see draft-files.ts for why, and for
 * what should replace it.
 */
export const LIBRARY_LIMITS = { file: 5 * 1024 * 1024, total: 40 * 1024 * 1024, files: 100, perRule: 5, note: 300 } as const;
export const RULE_FILES_JOB = "rule-files";

export type LibraryFile = { id: string; name: string; type: string; size: number; note: string; createdAt: Date; updatedAt: Date; rules: { id: string; name: string }[] };
export type LibraryResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SELECT = `select f.id, f.name, f.type, f.size, f.note, f.created_at, f.updated_at,
  coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.position, r.created_at) from rule_files x join rules r on r.id = x.rule_id where x.file_id = f.id), '[]'::jsonb) as rules
  from library_files f`;
const toFile = (row: any): LibraryFile => ({ id: row.id, name: row.name, type: row.type, size: row.size, note: row.note, createdAt: row.created_at, updatedAt: row.updated_at, rules: row.rules });

export const listLibraryFiles = async (db: Queryable, accountId: string): Promise<LibraryFile[]> => (await db.query(`${SELECT} where f.mail_account_id = $1 order by lower(f.name), f.id`, [accountId])).map(toFile);
export async function getLibraryFile(db: Queryable, accountId: string, id: string): Promise<LibraryFile | null> {
  const [row] = await db.query(`${SELECT} where f.id = $1 and f.mail_account_id = $2`, [id, accountId]);
  return row ? toFile(row) : null;
}
export async function readLibraryFile(db: Queryable, accountId: string, id: string): Promise<{ name: string; content: Buffer } | null> {
  const [row] = await db.query("select name, content from library_files where id = $1 and mail_account_id = $2", [id, accountId]);
  return row ? { name: row.name, content: Buffer.from(row.content, "base64") } : null;
}

export async function addLibraryFile(db: Db, input: { accountId: string; name: unknown; type: unknown; content: Buffer }): Promise<LibraryResult<{ id: string }>> {
  const file = { name: cleanFileName(input.name), type: cleanMediaType(input.type), size: input.content.length };
  const problem = fileProblem(file, LIBRARY_LIMITS.file);
  if (problem) return { ok: false, error: problem };
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`library-files:${input.accountId}`]);
    const [held] = await tx.query<{ n: number; size: number }>("select count(*)::int as n, coalesce(sum(size), 0)::int as size from library_files where mail_account_id = $1", [input.accountId]);
    if (held!.n >= LIBRARY_LIMITS.files) return { ok: false as const, error: `You can keep up to ${LIBRARY_LIMITS.files} files. Delete one first.` };
    if (held!.size + file.size > LIBRARY_LIMITS.total) return { ok: false as const, error: `Your files can take up ${formatBytes(LIBRARY_LIMITS.total)} together. Delete one first.` };
    const id = `file_${randomUUID()}`;
    await tx.query("insert into library_files (id, mail_account_id, name, type, size, content) values ($1, $2, $3, $4, $5, $6)", [id, input.accountId, file.name, file.type, file.size, input.content.toString("base64")]);
    return { ok: true as const, id };
  });
}

/** Change a file's name or note. The extension is part of what the file is, so a name without the same one gets it back. */
export async function updateLibraryFile(db: Queryable, accountId: string, id: string, change: { name?: string; note?: string }): Promise<LibraryResult> {
  const current = await getLibraryFile(db, accountId, id);
  if (!current) return { ok: false, error: "That file was not found." };
  let name = current.name;
  if (change.name !== undefined) {
    if (!change.name.trim()) return { ok: false, error: "Give the file a name." };
    const extension = /\.[^.]{1,20}$/.exec(current.name)?.[0] ?? "";
    name = cleanFileName(change.name.toLowerCase().endsWith(extension.toLowerCase()) ? change.name : `${change.name}${extension}`);
    const problem = fileProblem({ name, size: current.size }, LIBRARY_LIMITS.file);
    if (problem) return { ok: false, error: problem };
  }
  await db.query("update library_files set name = $3, note = $4, updated_at = now() where id = $1 and mail_account_id = $2", [id, accountId, name, (change.note ?? current.note).slice(0, LIBRARY_LIMITS.note)]);
  return { ok: true };
}

/** Delete a file. Rules stop attaching it; drafts that already carry it keep their copy. */
export async function deleteLibraryFile(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from library_files where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

export type DraftingRule = { id: string; name: string; enabled: boolean; fileIds: string[] };
/** The rules that draft a reply: the only ones a file can be given to. */
export async function listDraftingRules(db: Queryable, accountId: string): Promise<DraftingRule[]> {
  const rows = await db.query<{ id: string; name: string; enabled: boolean; actions: RuleAction[]; file_ids: string[] }>(
    `select r.id, r.name, r.enabled, r.actions, coalesce((select array_agg(x.file_id order by x.created_at, x.file_id) from rule_files x where x.rule_id = r.id), '{}') as file_ids
     from rules r where r.mail_account_id = $1 order by r.position, r.created_at`,
    [accountId],
  );
  return rows.filter((rule) => rule.actions.some((action) => action.type === "draft_reply")).map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, fileIds: rule.file_ids }));
}

/** Choose the rules that attach this file. Both the file and every rule must be this mailbox's. */
export async function setFileRules(db: Db, accountId: string, fileId: string, ruleIds: string[]): Promise<LibraryResult> {
  const wanted = [...new Set(ruleIds)];
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`library-files:${accountId}`]);
    const [file] = await tx.query("select id from library_files where id = $1 and mail_account_id = $2", [fileId, accountId]);
    if (!file) return { ok: false as const, error: "That file was not found." };
    const rules = await listDraftingRules(tx, accountId);
    const chosen = wanted.map((id) => rules.find((rule) => rule.id === id));
    if (chosen.some((rule) => !rule)) return { ok: false as const, error: "Choose rules that draft a reply." };
    const full = chosen.find((rule) => !rule!.fileIds.includes(fileId) && rule!.fileIds.length >= LIBRARY_LIMITS.perRule);
    if (full) return { ok: false as const, error: `“${full.name}” already attaches ${LIBRARY_LIMITS.perRule} files, which is the most a rule can.` };
    await tx.query("delete from rule_files where file_id = $1 and mail_account_id = $2 and not rule_id = any($3)", [fileId, accountId, wanted]);
    await tx.query("insert into rule_files (rule_id, file_id, mail_account_id) select unnest($1::text[]), $2, $3 on conflict do nothing", [wanted, fileId, accountId]);
    return { ok: true as const };
  });
}

export type RuleFileUse = { actionId: string; ruleName: string | null; fileNames: string[]; status: "queued" | "attached" | "skipped" | "failed"; note: string | null; subject: string; from: string; decisionId: string; createdAt: Date };
/** What rules have attached to drafts lately, for one file or all of them. */
export async function listRuleFileUses(db: Queryable, accountId: string, fileId: string | null = null, limit = 20): Promise<RuleFileUse[]> {
  const rows = await db.query(
    `select u.*, a.rule_name, d.id as decision_id, d.subject, d.from_email from rule_file_uses u join actions_log a on a.id = u.action_id join decisions d on d.id = a.decision_id
     where u.mail_account_id = $1 and ($2::text is null or $2 = any(u.file_ids)) order by u.created_at desc, u.action_id limit $3`,
    [accountId, fileId, limit],
  );
  return rows.map((row) => ({
    actionId: row.action_id, ruleName: row.rule_name, fileNames: row.file_names, status: row.status, note: row.note, subject: row.subject, from: row.from_email, decisionId: row.decision_id, createdAt: row.created_at,
  }));
}
