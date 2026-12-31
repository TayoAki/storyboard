import { decideFlag, FLAG_KEYS, FLAGS, isFlagKey, type FlagKey } from "@app/core";
import type { Db, Queryable } from "../db";
import { adminQuery } from "./columns";
import { logAdmin, notFoundResult, type AdminResult, type Operator } from "./log";

/** Longest a flag may keep a page or a job waiting. */
const FLAG_TIMEOUT_MS = 1500;

/**
 * Is this feature on for this mailbox? For the web app and the worker alike.
 * Never throws and never hangs: when the database cannot answer, it is the
 * flag's own fallback in packages/core/src/flags.ts.
 */
export async function flagOn(db: Queryable, key: FlagKey, mailboxId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const asked = db.query<{ enabled: boolean; rollout: number; target: boolean | null }>(
      "select f.enabled, f.rollout, t.is_on as target from admin_flags f left join admin_flag_targets t on t.flag_key = f.key and t.mail_account_id = $2 where f.key = $1", [key, mailboxId]);
    asked.catch(() => {}); // an answer that fails after the time is up is nobody's business
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the database did not answer in time")), FLAG_TIMEOUT_MS); });
    const [setting] = await Promise.race([asked, late]);
    return setting ? decideFlag(key, mailboxId, setting) : FLAGS[key].fallback;
  } catch (error) {
    console.error(`flag "${key}" could not be read, using its fallback`, error instanceof Error ? error.message : error);
    return FLAGS[key].fallback;
  } finally {
    clearTimeout(timer);
  }
}

export type FlagTarget = { mailboxId: string; on: boolean };
export type FlagState = {
  key: string; label: string; description: string; fallback: boolean;
  /** False when an operator has never changed it (or put it back): everyone has the fallback. */
  changed: boolean; enabled: boolean; rollout: number; targets: FlagTarget[]; updatedBy: string | null; updatedAt: Date | null;
  /** Of how many mailboxes it is on for, counted with the same decision the app makes. */
  on: number; mailboxes: number;
};

export async function listFlags(db: Queryable): Promise<FlagState[]> {
  // One after the other: inside a transaction there is only one connection.
  const rows = await adminQuery(db, "select f.key, f.enabled, f.rollout, f.updated_by, f.updated_at from admin_flags f");
  const targets = await adminQuery(db, "select t.flag_key, t.mail_account_id, t.is_on from admin_flag_targets t order by t.mail_account_id");
  const mailboxes = await adminQuery<{ id: string }>(db, "select m.id from mail_accounts m");
  return FLAG_KEYS.map((key) => {
    const row = rows.find((entry) => entry.key === key);
    const chosen: FlagTarget[] = targets.filter((entry) => entry.flag_key === key).map((entry) => ({ mailboxId: entry.mail_account_id, on: entry.is_on }));
    const choice = new Map(chosen.map((entry) => [entry.mailboxId, entry.on]));
    const { fallback } = FLAGS[key];
    const on = mailboxes.filter(({ id }) => (row ? decideFlag(key, id, { enabled: row.enabled, rollout: row.rollout, target: choice.get(id) }) : fallback)).length;
    return {
      key, label: FLAGS[key].label, description: FLAGS[key].description, fallback, changed: !!row, enabled: row?.enabled ?? fallback, rollout: row?.rollout ?? (fallback ? 100 : 0),
      targets: chosen, updatedBy: row?.updated_by ?? null, updatedAt: row?.updated_at ?? null, on, mailboxes: mailboxes.length,
    };
  });
}

export type FlagInput = { enabled: boolean; rollout: number; targets: FlagTarget[] };
const describe = (input: FlagInput) => ({ enabled: input.enabled, rollout: input.rollout, on: input.targets.filter((t) => t.on).map((t) => t.mailboxId).sort(), off: input.targets.filter((t) => !t.on).map((t) => t.mailboxId).sort() });

export async function setFlag(db: Db, by: Operator, key: string, input: FlagInput, reason: string): Promise<AdminResult> {
  if (!isFlagKey(key)) return notFoundResult("flag");
  return db.tx(async (tx): Promise<AdminResult> => {
    await tx.query("select pg_advisory_xact_lock(hashtext('admin-flag:' || $1))", [key]);
    const ids = input.targets.map((target) => target.mailboxId);
    if (new Set(ids).size !== ids.length) return { ok: false, code: "refused", message: "A mailbox is listed twice." };
    const known = await adminQuery<{ id: string }>(tx, "select m.id from mail_accounts m where m.id = any($1)", [ids]);
    const missing = ids.find((id) => !known.some((entry) => entry.id === id));
    if (missing) return { ok: false, code: "refused", message: `There is no mailbox with the id ${missing.slice(0, 80)}.` };
    const before = (await listFlags(tx)).find((flag) => flag.key === key)!;
    const [was, will] = [describe(before), describe(input)];
    if (before.changed && JSON.stringify(was) === JSON.stringify(will)) return { ok: true, already: true };
    await tx.query(
      `insert into admin_flags (key, enabled, rollout, updated_by) values ($1, $2, $3, $4)
       on conflict (key) do update set enabled = excluded.enabled, rollout = excluded.rollout, updated_by = excluded.updated_by, updated_at = now()`,
      [key, input.enabled, input.rollout, by.email],
    );
    await tx.query("delete from admin_flag_targets where flag_key = $1", [key]);
    await tx.query("insert into admin_flag_targets (flag_key, mail_account_id, is_on) select $1, t.id, t.is_on from unnest($2::text[], $3::boolean[]) t(id, is_on)", [key, ids, input.targets.map((target) => target.on)]);
    await logAdmin(tx, by, { action: "flag_changed", targetKind: "flag", targetId: key, reason, detail: { before: before.changed ? was : "default", after: will } });
    return { ok: true };
  });
}

/** Back to what the code says: as if no operator had ever touched it. */
export async function resetFlag(db: Db, by: Operator, key: string, reason: string): Promise<AdminResult> {
  if (!isFlagKey(key)) return notFoundResult("flag");
  return db.tx(async (tx): Promise<AdminResult> => {
    await tx.query("select pg_advisory_xact_lock(hashtext('admin-flag:' || $1))", [key]);
    const before = (await listFlags(tx)).find((flag) => flag.key === key)!;
    if (!before.changed) return { ok: true, already: true };
    await tx.query("delete from admin_flag_targets where flag_key = $1", [key]);
    await tx.query("delete from admin_flags where key = $1", [key]);
    await logAdmin(tx, by, { action: "flag_changed", targetKind: "flag", targetId: key, reason, detail: { before: describe(before), after: "default" } });
    return { ok: true };
  });
}
