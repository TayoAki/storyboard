import { isBlockableAddress, senderDomain } from "@app/core";
import type { Db, Queryable } from "./db";
import { applySenderAction, blockRuleId, type SenderActionResult } from "./senders";

/** Blocked senders as the mail client shows them. The list and its rule belong to the senders screen; this adds blocking an address by name, and what the rule caught. */
export type BlockedSender = { id: string; email: string; name: string | null; blockedAt: Date | null; caught: number; lastCaught: { decisionId: string; subject: string; at: Date } | null };

export async function listBlockedSenders(db: Queryable, accountId: string): Promise<BlockedSender[]> {
  const rows = await db.query(
    `select s.id, s.email, s.name, s.blocked_at, coalesce(c.n, 0) as caught, c.id as decision_id, c.subject, c.at
     from senders s left join lateral (
       select count(*) over ()::int as n, d.id, d.subject, d.created_at as at from decisions d
       where d.mail_account_id = $1 and lower(d.from_email) = s.email and d.rule_id = $2 order by d.created_at desc limit 1) c on true
     where s.mail_account_id = $1 and s.blocked order by s.blocked_at desc nulls last, s.email`,
    [accountId, blockRuleId(accountId)],
  );
  return rows.map((row) => ({ id: row.id, email: row.email, name: row.name, blockedAt: row.blocked_at, caught: row.caught, lastCaught: row.decision_id ? { decisionId: row.decision_id, subject: row.subject, at: row.at } : null }));
}
export async function isBlockedSender(db: Queryable, accountId: string, email: string): Promise<boolean> {
  return (await db.query("select 1 from senders where mail_account_id = $1 and email = $2 and blocked", [accountId, email.trim().toLowerCase()])).length > 0;
}

/** Block an address, known to the app or not. From then on the app's own rule archives its mail, which can be undone per email. */
export async function blockAddress(db: Db, accountId: string, raw: string): Promise<{ ok: true; result: SenderActionResult } | { ok: false; error: string }> {
  const email = raw.trim().toLowerCase();
  const [account] = await db.query<{ email: string }>("select email from mail_accounts where id = $1", [accountId]);
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) || email.length > 254 || !isBlockableAddress(email)) return { ok: false, error: "Enter a full email address." };
  if (email === account?.email.toLowerCase()) return { ok: false, error: "That is your own address." };
  const [sender] = await db.query<{ id: string }>(
    `insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at) values ('snd_' || md5($1 || ':' || $2), $1, $2, $3, now(), now())
     on conflict (mail_account_id, email) do update set email = excluded.email returning id`,
    [accountId, email, senderDomain(email)],
  );
  return { ok: true, result: await applySenderAction(db, accountId, [sender!.id], "block") };
}
