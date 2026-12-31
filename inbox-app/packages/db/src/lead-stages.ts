import { cleanName } from "@app/core";
import type { Db, Queryable } from "./db";
import { isDuplicate, newId, peopleGone, PeopleError } from "./people";

/** The user's own pipeline: stages in order, and reasons a lead is lost. */

export type StageKind = "open" | "won" | "lost";
export type LeadStage = { id: string; name: string; kind: StageKind; position: number; leads: number };
export type LostReason = { id: string; name: string; archived: boolean; leads: number };
export const MAX_STAGES = 12;
const STARTING_STAGES: [string, StageKind][] = [["New", "open"], ["Contacted", "open"], ["Talking", "open"], ["Offer made", "open"], ["Won", "won"], ["Lost", "lost"]];
const STARTING_REASONS = ["No answer", "Too expensive", "Chose someone else", "Not the right time", "Not a fit"];

/** The first look at the pipeline makes one to start from. Safe to call at any time. */
export async function ensureLeadStages(db: Db, accountId: string): Promise<void> {
  if ((await db.query("select 1 from lead_stages where mail_account_id = $1 limit 1", [accountId])).length > 0) return;
  await db.tx((tx) => makeStages(tx, accountId));
}
export async function makeStages(tx: Queryable, accountId: string): Promise<void> {
  await lockStages(tx, accountId);
  if ((await tx.query("select 1 from lead_stages where mail_account_id = $1 limit 1", [accountId])).length > 0) return;
  for (const [position, [name, kind]] of STARTING_STAGES.entries()) await tx.query("insert into lead_stages (id, mail_account_id, name, kind, position) values ($1, $2, $3, $4, $5)", [newId("st"), accountId, name, kind, position]);
  for (const [position, name] of STARTING_REASONS.entries()) await tx.query("insert into lead_lost_reasons (id, mail_account_id, name, position) values ($1, $2, $3, $4) on conflict do nothing", [newId("lr"), accountId, name, position]);
}
const lockStages = (tx: Queryable, accountId: string) => tx.query("select pg_advisory_xact_lock(hashtext($1))", [`lead-stages:${accountId}`]);

export const listLeadStages = (db: Queryable, accountId: string) =>
  db.query<LeadStage>("select s.id, s.name, s.kind, s.position, (select count(*)::int from leads l where l.stage_id = s.id) as leads from lead_stages s where s.mail_account_id = $1 order by s.position, s.created_at", [accountId]);

export type StageInput = { id?: string; name: string; kind: StageKind };

/**
 * Save the whole pipeline in its new order. A stage left out is deleted; the
 * leads in it move to the stage named in `moveTo`, or the save is refused.
 * There is always at least one open stage, exactly one for won and one for lost.
 */
export async function saveLeadStages(db: Db, accountId: string, stages: StageInput[], moveTo: Record<string, string> = {}): Promise<void> {
  if (stages.length > MAX_STAGES) throw new PeopleError(`A pipeline can have up to ${MAX_STAGES} stages.`);
  const clean = stages.map((stage) => ({ ...stage, name: cleanName(stage.name, 40) }));
  if (clean.some((stage) => !stage.name)) throw new PeopleError("Every stage needs a name.", 400, "stages");
  if (new Set(clean.map((stage) => stage.name!.toLowerCase())).size !== clean.length) throw new PeopleError("Two stages have the same name.", 400, "stages");
  const count = (kind: StageKind) => clean.filter((stage) => stage.kind === kind).length;
  if (count("open") < 1 || count("won") !== 1 || count("lost") !== 1) throw new PeopleError("Keep at least one open stage, one for won and one for lost.", 400, "stages");
  await db.tx(async (tx) => {
    await lockStages(tx, accountId);
    const current = await listLeadStages(tx, accountId);
    for (const stage of clean) {
      if (!stage.id) continue;
      const known = current.find((entry) => entry.id === stage.id);
      if (!known) throw new PeopleError("The pipeline was changed somewhere else. Reload the page.", 409);
      if (known.kind !== stage.kind && known.leads > 0) throw new PeopleError(`“${known.name}” has leads in it, so it cannot change between open, won and lost.`, 409);
    }
    const kept = new Set(clean.map((stage) => stage.id).filter(Boolean));
    // Names swap freely: park the old ones first, so the unique index never sees two alike.
    await tx.query("update lead_stages set name = id where mail_account_id = $1", [accountId]);
    for (const [position, stage] of clean.entries()) {
      if (stage.id) await tx.query("update lead_stages set name = $3, kind = $4, position = $5 where id = $1 and mail_account_id = $2", [stage.id, accountId, stage.name, stage.kind, position]);
      else await tx.query("insert into lead_stages (id, mail_account_id, name, kind, position) values ($1, $2, $3, $4, $5)", [newId("st"), accountId, stage.name, stage.kind, position]);
    }
    for (const gone of current.filter((stage) => !kept.has(stage.id))) {
      const target = clean.find((stage) => stage.id && stage.id === moveTo[gone.id]);
      const used = (await tx.query("select 1 from leads where stage_id = $1 limit 1", [gone.id])).length > 0;
      if (used && (!target || target.kind !== gone.kind)) throw new PeopleError(`“${gone.name}” still has leads. Choose another stage of the same kind for them.`, 409, "moveTo");
      if (used) await tx.query("update leads set stage_id = $2, stage_since = now(), updated_at = now() where stage_id = $1", [gone.id, target!.id]);
      await tx.query("delete from lead_stages where id = $1", [gone.id]);
    }
  });
}

export const listLostReasons = (db: Queryable, accountId: string) =>
  db.query<LostReason>("select r.id, r.name, r.archived, (select count(*)::int from leads l where l.lost_reason_id = r.id) as leads from lead_lost_reasons r where r.mail_account_id = $1 order by r.archived, r.position, r.created_at", [accountId]);

const reasonName = (value: string) => {
  const name = cleanName(value, 60);
  if (!name) throw new PeopleError("Give the reason a name.", 400, "name");
  return name;
};
const taken = (error: unknown) => { throw isDuplicate(error) ? new PeopleError("You already have this reason.", 409, "name") : error; };
export async function addLostReason(db: Queryable, accountId: string, name: string): Promise<string> {
  const id = newId("lr");
  if ((await listLostReasons(db, accountId)).length >= 50) throw new PeopleError("You can have up to 50 reasons.", 409);
  await db.query("insert into lead_lost_reasons (id, mail_account_id, name, position) values ($1, $2, $3, (select coalesce(max(position), 0) + 1 from lead_lost_reasons where mail_account_id = $2))", [id, accountId, reasonName(name)]).catch(taken);
  return id;
}
export async function updateLostReason(db: Queryable, accountId: string, id: string, input: { name?: string; archived?: boolean }): Promise<void> {
  const rows = await db.query("update lead_lost_reasons set name = coalesce($3, name), archived = coalesce($4, archived) where id = $1 and mail_account_id = $2 returning id", [id, accountId, input.name === undefined ? null : reasonName(input.name), input.archived ?? null]).catch(taken);
  if (!rows?.length) throw peopleGone("reason");
}
/** Only a reason no lead has can go; one in use is archived instead. */
export async function deleteLostReason(db: Queryable, accountId: string, id: string): Promise<void> {
  const [reason] = await db.query<{ used: boolean }>("select exists (select 1 from leads where lost_reason_id = r.id) as used from lead_lost_reasons r where r.id = $1 and r.mail_account_id = $2", [id, accountId]);
  if (!reason) throw peopleGone("reason");
  if (reason.used) throw new PeopleError("Leads have this reason. Stop offering it instead.", 409);
  await db.query("delete from lead_lost_reasons where id = $1", [id]);
}
