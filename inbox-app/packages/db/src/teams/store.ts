import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { saidToTeams, TEAMS_ACTIVE_MINUTES } from "@app/core";
import type { Actor } from "../actor";
import type { Db, Queryable } from "../db";
import { memberAccess } from "../mailboxes";
import { deriveKey } from "../notify/secrets";
import { TALK_HOURS } from "../notify/talk";
import { enqueue } from "../queue";
import type { MailAccount } from "../repo";

/**
 * The assistant in Microsoft Teams. The worker reads and writes the chat
 * (apps/worker/src/features/teams.ts), the web server thinks
 * (apps/web/lib/teams/talk.ts), and they meet here.
 */
export const TEAMS_JOBS = { listen: "teams-listen", ask: "teams-ask", send: "teams-send" } as const;
type Who = { userId: string; mailboxId: string };
type Result = { ok: true } | { ok: false; error: string };
/** What the worker says to the web server is signed with a key only the two can make, so nobody else can have a message answered. */
export const signTeams = (id: string): string => createHmac("sha256", deriveKey("teams-heard")).update(id).digest("hex");
export function verifyTeamsSigned(id: string, signature: string | null): boolean {
  const good = Buffer.from(signTeams(id));
  const given = Buffer.from(signature ?? "");
  return given.length === good.length && timingSafeEqual(given, good);
}
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export type TeamsLink = { connectionId: string; name: string; status: string; connectionError: string | null; mine: boolean; talk: { live: boolean; every: boolean; error: string | null; pushed: boolean } | null };
/** The Teams sign-ins of a mailbox, and whether the assistant answers this person there. */
export const listTeams = async (db: Queryable, who: Who): Promise<TeamsLink[]> => (await db.query(
  `select c.id, c.name, c.status, c.error as connection_error, ${SIGNED_IN("$2")} as mine, t.live, t.every, t.error, t.pushed_at is not null as pushed
   from tool_connections c left join teams_talks t on t.connection_id = c.id and t.user_id = $2 and t.app_account_id = c.app_account_id
   where c.mail_account_id = $1 and c.app = 'microsoft_teams' and not c.sample order by c.created_at`, [who.mailboxId, who.userId]))
  .map((row) => ({ connectionId: row.id, name: row.name, status: row.status, connectionError: row.connection_error, mine: row.mine, talk: row.live === null ? null : { live: row.live, every: row.every, error: row.error, pushed: row.pushed } }));
/** Whoever signed in to Teams. A colleague with the same mailbox must not switch on answers in somebody else's private chat. */
function SIGNED_IN(user: string) {
  return `exists (select 1 from app_connect_attempts s where s.connection_id = c.id and s.app_account_id = c.app_account_id and s.user_id = ${user} and s.status = 'connected')`;
}

/** Switch it on for one's own sign-in. One each: on for this mailbox, it stops for another. */
export async function startTeams(db: Db, who: Who, connectionId: string): Promise<Result> {
  return db.tx(async (tx) => {
    const [row] = await tx.query<{ app_account_id: string; mine: boolean }>(
      `select c.app_account_id, ${SIGNED_IN("$3")} as mine from tool_connections c where c.id = $1 and c.mail_account_id = $2 and c.app = 'microsoft_teams' and not c.sample for update`, [connectionId, who.mailboxId, who.userId]);
    if (!row) return { ok: false as const, error: "That connection was not found." };
    if (!row.mine) return { ok: false as const, error: "Only the person who signed in to this Teams account can switch this on. Connect your own." };
    await tx.query("delete from teams_talks where (user_id = $1 and connection_id <> $2) or (connection_id = $2 and (user_id <> $1 or app_account_id <> $3))", [who.userId, connectionId, row.app_account_id]);
    const [talk] = await tx.query<{ id: string }>(
      `insert into teams_talks (id, connection_id, app_account_id, user_id, mail_account_id) values ($1, $2, $3, $4, $5)
       on conflict (connection_id) do update set live = true, heard_until = now(), active_until = null, error = null, failures = 0, next_at = now(), sub_retry_at = null returning id`,
      [`tmt_${randomUUID()}`, connectionId, row.app_account_id, who.userId, who.mailboxId]);
    await say(tx, talk!.id, "I am here. Write “Inbox” and then what you want to know, for example: Inbox, what needs an answer today?");
    await wakeTeams(tx, talk!.id, new Date());
    return { ok: true as const };
  });
}
export async function changeTeams(db: Db, who: Who, connectionId: string, change: { live?: false; every?: boolean }): Promise<Result> {
  const [row] = await db.query<{ id: string }>("update teams_talks set live = coalesce($4, live), every = coalesce($5, every) where connection_id = $1 and user_id = $2 and mail_account_id = $3 returning id", [connectionId, who.userId, who.mailboxId, change.live ?? null, change.every ?? null]);
  if (row && change.live === false) await wakeTeams(db, row.id, new Date()); // it takes back what Microsoft was asked to tell us
  return row ? { ok: true } : { ok: false, error: "That connection was not found." };
}

// ---- looking ----

/** The next look at a chat. There is only ever one ahead: an earlier one takes the place of a later one. */
export async function wakeTeams(db: Queryable, talkId: string, at: Date): Promise<void> {
  const [talk] = await db.query<{ mail_account_id: string }>("update teams_talks set next_at = $2 where id = $1 returning mail_account_id", [talkId, at]);
  if (!talk) return;
  await db.query("delete from jobs where type = $1 and payload->>'talkId' = $2 and (status = 'done' or (status = 'queued' and run_at > $3))", [TEAMS_JOBS.listen, talkId, at]);
  const [held] = await db.query("select 1 from jobs where type = $1 and payload->>'talkId' = $2 and status = 'queued' limit 1", [TEAMS_JOBS.listen, talkId]);
  if (!held) await enqueue(db, { type: TEAMS_JOBS.listen, key: `${TEAMS_JOBS.listen}:${talkId}:${randomUUID()}`, payload: { accountId: talk.mail_account_id, talkId }, runAt: at, maxAttempts: 1 });
}
/** For the worker's round every minute: a chat whose next look got lost is looked at again. And what is a day old goes. */
export async function sweepTeams(db: Queryable): Promise<void> {
  await db.query("delete from teams_messages where created_at < now() - interval '1 day'");
  for (const { id } of await db.query<{ id: string }>("select t.id from teams_talks t join tool_connections c on c.id = t.connection_id and c.app_account_id = t.app_account_id where t.live and t.next_at < now() - interval '3 minutes' limit 200")) await wakeTeams(db, id, new Date());
}

export type TeamsTalk = {
  id: string; connection_id: string; app_account_id: string; mail_account_id: string; user_id: string; live: boolean; every: boolean; heard_until: Date; active_until: Date | null; failures: number;
  sub_id: string | null; sub_expires_at: Date | null; sub_retry_at: Date | null; pushed_at: Date | null; /** The connection still is the sign-in it was switched on for. */ same: boolean; paused: boolean;
};
export const teamsTalk = async (db: Queryable, id: string): Promise<TeamsTalk | null> => (await db.query<TeamsTalk>(
  "select t.*, c.app_account_id = t.app_account_id as same, c.status = 'paused' as paused from teams_talks t join tool_connections c on c.id = t.connection_id where t.id = $1", [id]))[0] ?? null;

export type TeamsNote = { id: string; text: string; at: Date };
/** Go through what was written since the last look. Gives how much of it was for the assistant; the rest is not kept. */
export async function hearNotes(db: Db, talkId: string, notes: TeamsNote[]): Promise<number> {
  return db.tx(async (tx) => {
    const [talk] = await tx.query<TeamsTalk>("select * from teams_talks where id = $1 for update", [talkId]);
    if (!talk?.live) return 0;
    let until = talk.heard_until.getTime();
    let active = talk.active_until?.getTime() ?? 0;
    let heard = 0;
    const own = new Set((await tx.query<{ remote_id: string }>("select remote_id from teams_messages where talk_id = $1 and ours and remote_id is not null", [talkId])).map((row) => row.remote_id));
    for (const note of notes.filter((entry) => entry.at.getTime() > until).sort((a, b) => a.at.getTime() - b.at.getTime())) {
      until = note.at.getTime();
      const text = own.has(note.id) ? null : saidToTeams(note.text, { every: talk.every, active: until < active });
      // What is an hour old, because the worker stood still, is not answered out of the blue.
      if (text === null || until < Date.now() - 3_600_000) continue;
      active = Math.max(active, until + TEAMS_ACTIVE_MINUTES * 60_000);
      const id = `tms_${randomBytes(24).toString("hex")}`;
      if (!(await tx.query("insert into teams_messages (id, talk_id, ours, remote_id, body) values ($1, $2, false, $3, $4) on conflict do nothing returning id", [id, talkId, note.id, text.slice(0, 4000)])).length) continue;
      heard++;
      await enqueue(tx, { type: TEAMS_JOBS.ask, key: `${TEAMS_JOBS.ask}:${id}`, payload: { accountId: talk.mail_account_id, teamsMessageId: id }, maxAttempts: 5 });
    }
    await tx.query("update teams_talks set heard_until = $2, active_until = $3, failures = 0, error = null where id = $1", [talkId, new Date(until), active ? new Date(active) : null]);
    return heard;
  });
}
export const teamsFailed = (db: Queryable, talkId: string, error: string) => db.query("update teams_talks set failures = failures + 1, error = $2 where id = $1", [talkId, error.slice(0, 400)]);

// ---- Microsoft telling us ----

/** What Microsoft has to say back to prove that a notice is its own. Kept as a hash. */
export async function newTeamsSecret(db: Queryable, talkId: string): Promise<string> {
  const secret = randomBytes(32).toString("hex");
  await db.query("update teams_talks set sub_hash = $2, sub_id = null where id = $1", [talkId, sha(secret)]);
  return secret;
}
export const saveTeamsSub = (db: Queryable, talkId: string, sub: { id: string; expiresAt: Date } | { retryAt: Date }) => "id" in sub
  ? db.query("update teams_talks set sub_id = $2, sub_expires_at = $3, sub_retry_at = null where id = $1", [talkId, sub.id, sub.expiresAt])
  : db.query("update teams_talks set sub_id = null, sub_expires_at = null, pushed_at = null, sub_retry_at = $2 where id = $1", [talkId, sub.retryAt]);
/** A notice that something was written, or that the arrangement is about to end. It only ever makes the worker look. */
export async function verifyTeamsNotice(db: Queryable, notice: { subscriptionId: string; clientState: string; lifecycle: boolean }): Promise<boolean> {
  const [row] = await db.query<{ id: string; sub_hash: string | null }>("select id, sub_hash from teams_talks where sub_id = $1 and live", [notice.subscriptionId]);
  if (!row?.sub_hash || !timingSafeEqual(Buffer.from(sha(notice.clientState)), Buffer.from(row.sub_hash))) return false;
  await db.query(`update teams_talks set ${notice.lifecycle ? "sub_expires_at = now()" : "pushed_at = now()"} where id = $1`, [row.id]);
  await wakeTeams(db, row.id, new Date());
  return true;
}

// ---- thinking and answering ----

export type TeamsPerson = { talkId: string; account: MailAccount; actor: Actor; cards: string[] };
/** Take a message to answer it, once. Null when somebody did, or when it is not for us any more: switched off, signed in again, no longer a member, closing the account. */
export async function takeTeamsMessage(db: Queryable, id: string): Promise<(TeamsPerson & { text: string }) | null> {
  const [row] = await db.query<{ talk_id: string; body: string }>("update teams_messages set status = 'taken' where id = $1 and not ours and status = 'new' and created_at > now() - interval '1 hour' returning talk_id, body", [id]);
  if (!row) return null;
  const [talk] = await db.query<{ user_id: string; cards: string[]; account: MailAccount }>(
    `select t.user_id, t.cards, to_jsonb(a) - 'created_at' as account from teams_talks t join tool_connections c on c.id = t.connection_id join mail_accounts a on a.id = t.mail_account_id
     where t.id = $1 and t.live and c.app_account_id = t.app_account_id and not exists (select 1 from account_closures l where l.user_id = t.user_id)`, [row.talk_id]);
  const actor = talk ? await memberAccess(db, talk.user_id, talk.account.id) : null;
  return talk && actor ? { talkId: row.talk_id, account: talk.account, actor, cards: talk.cards, text: row.body } : null;
}
export async function teamsChat(db: Queryable, talkId: string): Promise<string> {
  const [row] = await db.query<{ talk_chat: string }>(
    "update teams_talks set talk_chat = case when talk_at > now() - make_interval(hours => $3) then coalesce(talk_chat, $2) else $2 end, talk_at = now() where id = $1 returning talk_chat", [talkId, `teams_${randomUUID()}`, TALK_HOURS]);
  return row!.talk_chat;
}
export const endTeamsChat = (db: Queryable, talkId: string) => db.query("update teams_talks set talk_chat = null, talk_at = null, cards = '{}' where id = $1", [talkId]);
export const teamsCards = (db: Queryable, talkId: string, cards: string[]) => db.query("update teams_talks set cards = $2 where id = $1", [talkId, cards]);
/** Something for the worker to write in the chat. `body` is HTML the app made itself. */
async function say(db: Queryable, talkId: string, body: string): Promise<void> {
  const id = `tms_${randomUUID()}`;
  const [talk] = await db.query<{ mail_account_id: string }>("insert into teams_messages (id, talk_id, ours, body) select $1, id, true, $3 from teams_talks where id = $2 returning (select mail_account_id from teams_talks where id = $2)", [id, talkId, body]);
  if (!talk) return;
  await enqueue(db, { type: TEAMS_JOBS.send, key: `${TEAMS_JOBS.send}:${id}`, payload: { accountId: talk.mail_account_id, teamsMessageId: id }, maxAttempts: 3 });
}
export { say as sayInTeams };
export const takeTeamsAnswer = async (db: Queryable, id: string): Promise<{ talk_id: string; body: string } | null> =>
  (await db.query<{ talk_id: string; body: string }>("update teams_messages set status = 'taken' where id = $1 and ours and status = 'new' returning talk_id, body", [id]))[0] ?? null;
export async function teamsAnswerWent(db: Queryable, id: string, result: { remoteId: string | null } | { again: true } | { failed: true }): Promise<void> {
  if ("again" in result || "failed" in result) return void (await db.query("update teams_messages set status = $2 where id = $1", [id, "again" in result ? "new" : "failed"]));
  await db.query("update teams_messages set status = 'sent', remote_id = $2 where id = $1", [id, result.remoteId]);
}
/** An answer to a question keeps the conversation open for a while. */
export const teamsActive = (db: Queryable, talkId: string) => db.query("update teams_talks set active_until = greatest(active_until, now() + make_interval(mins => $2)) where id = $1", [talkId, TEAMS_ACTIVE_MINUTES]);
