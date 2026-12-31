import { randomUUID } from "node:crypto";
import { checkValue, may, cleanText, scopeNeed, TIER, type ActionType } from "@app/core";
import { currentActor } from "../actor";
import { listApiKeys, type ApiKey } from "../api-keys";
import { refreshDecisionStatus } from "../commands";
import { SENT_BY_OWNER } from "../conversation";
import type { Db, Queryable } from "../db";
import { memberAccess } from "../mailboxes";
import { announceReviews } from "../notify/settings";

/**
 * What another AI tool may do through this app's own tool server: read, and
 * propose. A proposal is an ordinary waiting action in the review queue. Only
 * changes that can be undone, and drafts, can be proposed: nothing here can
 * become an email that was sent.
 */
export const PROPOSABLE = ["label", "archive", "star", "mark_read", "draft_reply"] as const satisfies readonly ActionType[];
export type Proposable = (typeof PROPOSABLE)[number];
export const PROPOSALS_WAITING = 50;
export const PROPOSALS_PER_DAY = 200;
export const MAX_DRAFT = 5000;

export type ServerKey = { key: ApiKey; mayPropose: boolean; /** Why it cannot be given the right to propose, or null. */ whyNot: string | null };
const whyNoProposals = (key: Pick<ApiKey, "scopes" | "state">): string | null =>
  key.state !== "active" ? "This key no longer works." : !key.scopes.includes("read") ? "It cannot read." : key.scopes.includes("review:write") ? "It can approve things, and nobody should approve their own proposals. Make a key that only reads." : null;

/** Proposing changes what is in the mailbox's queue, so the person who made the key must be able to act there today. Not a scope a key is given, but treated as one. */
const MAKER = "The person who made it may only look at this mailbox.";
const makerMay = async (db: Queryable, key: Pick<ApiKey, "createdBy">, accountId: string) => may(await memberAccess(db, key.createdBy, accountId), scopeNeed("propose"));

export async function listServerKeys(db: Queryable, accountId: string): Promise<ServerKey[]> {
  const on = new Set((await db.query<{ key_id: string }>("select key_id from tool_server_keys where mail_account_id = $1 and may_propose", [accountId])).map((row) => row.key_id));
  const keys = (await listApiKeys(db, accountId)).filter((key) => key.state === "active");
  return Promise.all(keys.map(async (key) => {
    const whyNot = whyNoProposals(key) ?? ((await makerMay(db, key, accountId)) ? null : MAKER);
    return { key, mayPropose: on.has(key.id) && !whyNot, whyNot };
  }));
}
export async function setMayPropose(db: Queryable, accountId: string, keyId: string, on: boolean): Promise<{ ok: true } | { ok: false; error: string; missing?: boolean }> {
  const found = (await listServerKeys(db, accountId)).find(({ key }) => key.id === keyId);
  if (!found) return { ok: false, error: "That key was not found.", missing: true };
  // Like renaming or revoking: one's own key, or any key as an admin.
  const actor = currentActor();
  if (actor && !may(actor, "team") && found.key.createdBy !== actor.userId) return { ok: false, error: "Somebody else made that key. Ask them or an admin." };
  if (on && found.whyNot) return { ok: false, error: found.whyNot };
  await db.query("insert into tool_server_keys (key_id, mail_account_id, may_propose) values ($1,$2,$3) on conflict (key_id) do update set may_propose = excluded.may_propose, updated_at = now()", [keyId, accountId, on]);
  return { ok: true };
}
/** Looked up for every request, so switching it off works at once. */
export async function mayPropose(db: Queryable, key: ApiKey): Promise<boolean> {
  if (whyNoProposals(key) || !(await makerMay(db, key, key.accountId))) return false;
  // The key's own scopes, not the ones its maker's role leaves today: a key that could approve tomorrow does not propose today.
  return (await db.query("select 1 from tool_server_keys t join api_keys k on k.id = t.key_id where t.key_id = $1 and t.mail_account_id = $2 and t.may_propose and not 'review:write' = any(k.scopes)", [key.id, key.accountId])).length > 0;
}

export type ProposalInput = { decisionId: string; action: Proposable; label?: string; body?: string; why: string };
export type ProposalResult = { ok: true; id: string; actionId: string } | { ok: false; error: string };

/** The parameters of the action, checked as strictly as what the app's own AI writes. */
function paramsFor(input: ProposalInput): { ok: true; params: Record<string, string> } | { ok: false; error: string } {
  if (input.action === "label") {
    const checked = checkValue("label", input.label);
    return checked.ok ? { ok: true, params: { label: checked.value } } : { ok: false, error: `The label cannot be used. ${checked.problem}.` };
  }
  if (input.action === "draft_reply") {
    const body = cleanText(input.body, MAX_DRAFT + 1).trim();
    if (!body) return { ok: false, error: "A draft needs a body." };
    return body.length > MAX_DRAFT ? { ok: false, error: `A draft can be at most ${MAX_DRAFT} characters.` } : { ok: true, params: { body } };
  }
  return { ok: true, params: {} };
}

export async function proposeAction(db: Db, key: ApiKey, input: ProposalInput): Promise<ProposalResult> {
  const accountId = key.accountId;
  if (!(PROPOSABLE as readonly string[]).includes(input.action)) return { ok: false, error: "That kind of action cannot be proposed." };
  const read = paramsFor(input);
  if (!read.ok) return read;
  const why = cleanText(input.why, 300).replace(/\s+/g, " ").trim();
  if (!why) return { ok: false, error: "Say why, in a few words. The person deciding sees it." };
  const made = await db.tx(async (tx): Promise<ProposalResult> => {
    // Counted one at a time, so requests side by side cannot pass the limits together.
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    if (!(await mayPropose(tx, key))) return { ok: false, error: "This key may not propose anything." };
    const [decision] = await tx.query("select id, reason from decisions where id = $1 and mail_account_id = $2 for update", [input.decisionId, accountId]);
    if (!decision) return { ok: false, error: "There is no email with that id." };
    if (decision.reason === SENT_BY_OWNER) return { ok: false, error: "That is an email the user sent. Only received mail can be proposed for." };
    const [count] = await tx.query<{ waiting: number; today: number }>(
      `select (select count(*)::int from tool_proposals p join actions_log a on a.id = p.action_id where p.mail_account_id = $1 and a.status = 'awaiting_approval') as waiting,
              (select count(*)::int from tool_proposals where mail_account_id = $1 and created_at > now() - interval '1 day') as today`, [accountId]);
    if (count!.waiting >= PROPOSALS_WAITING) return { ok: false, error: `${PROPOSALS_WAITING} proposals are waiting for the user already. Wait until some are decided.` };
    if (count!.today >= PROPOSALS_PER_DAY) return { ok: false, error: "That is the most proposals for one day." };
    const [same] = await tx.query("select 1 from actions_log where decision_id = $1 and type = $2 and params = $3::jsonb and status in ('awaiting_approval', 'pending', 'scheduled', 'executing', 'applied')", [decision.id, input.action, JSON.stringify(read.params)]);
    if (same) return { ok: false, error: "That is already waiting or done for this email." };
    const actionId = randomUUID();
    const reason = `Proposed by “${key.name}”, another AI tool: “${why}”`;
    await tx.query(
      `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, asked, ask_reason)
       select $1, $2, coalesce(max(position), -1) + 1, $3, $4, $5, 'awaiting_approval', $6, true, $6 from actions_log where decision_id = $2`,
      [actionId, decision.id, input.action, TIER[input.action], JSON.stringify(read.params), reason],
    );
    const id = `tpr_${randomUUID()}`;
    await tx.query("insert into tool_proposals (id, mail_account_id, key_id, key_name, action_id, why) values ($1,$2,$3,$4,$5,$6)", [id, accountId, key.id, key.name, actionId, why]);
    await refreshDecisionStatus(tx, decision.id);
    return { ok: true, id, actionId };
  });
  // Telling the user is a courtesy: the proposal stands either way.
  if (made.ok) await announceReviews(db, accountId, input.decisionId).catch((error) => console.error("[tool server] announce", error));
  return made;
}

export type ProposalRow = { id: string; keyName: string; why: string; action: string; params: Record<string, string>; status: string; decisionId: string; from: string; subject: string; createdAt: Date };
export async function listProposals(db: Queryable, accountId: string, limit = 50): Promise<ProposalRow[]> {
  return db.query(
    `select p.id, p.key_name as "keyName", p.why, a.type as action, a.params, a.status, d.id as "decisionId", d.from_email as "from", d.subject, p.created_at as "createdAt"
     from tool_proposals p join actions_log a on a.id = p.action_id join decisions d on d.id = a.decision_id where p.mail_account_id = $1 order by p.created_at desc, p.id limit $2`,
    [accountId, limit],
  );
}
export type ServerRequest = { id: string; keyName: string; what: string | null; status: number; error: string | null; durationMs: number; createdAt: Date };
/** What other programs asked this app's tool server for: which tool, never the words. */
export async function listServerRequests(db: Queryable, accountId: string, limit = 100): Promise<ServerRequest[]> {
  return db.query(
    `select l.id::text, k.name as "keyName", l.resource as what, l.status, l.error_code as error, l.duration_ms as "durationMs", l.created_at as "createdAt"
     from api_request_log l join api_keys k on k.id = l.key_id where l.mail_account_id = $1 and l.path = '/api/mcp' order by l.id desc limit $2`,
    [accountId, limit],
  );
}
