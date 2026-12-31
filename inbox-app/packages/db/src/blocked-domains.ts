import { isPublicMailDomain, senderDomain } from "@app/core";
import { addColdAllowed } from "./cold-email";
import type { Db, Queryable } from "./db";
import { upsertRule } from "./repo";

/**
 * Whole domains whose mail is archived, and the addresses the person trusts.
 *
 * Blocking goes through one ordinary rule the app keeps itself, so every email
 * it handles is logged and can be undone. Trusted addresses are the same list
 * the cold email filter uses (cold_email_allowed); an address on it is also
 * left out of a blocked domain.
 */
export const MAX_BLOCKED_DOMAINS = 200;
export const BLOCKED_DOMAINS_LABEL = "Blocked domain";
export const BLOCKED_DOMAINS_RULE = "Blocked domains";
export const blockedDomainsRuleId = (accountId: string) => `rule_blocked_domains_${accountId}`;

const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/;

/** "Shop.example", "@shop.example", "news@shop.example" and "https://shop.example/x" all mean shop.example. Null when it is not a domain. */
export function cleanDomain(input: string): string | null {
  const text = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  const domain = text.slice(text.lastIndexOf("@") + 1).replace(/\.$/, "");
  return DOMAIN.test(domain) ? domain : null;
}

export type BlockedDomain = { domain: string; createdAt: Date; /** Senders seen from it so far. */ senders: number };

export async function listBlockedDomains(db: Queryable, accountId: string): Promise<BlockedDomain[]> {
  const rows = await db.query(
    `select b.domain, b.created_at, (select count(*)::int from senders s where s.mail_account_id = b.mail_account_id and s.domain = b.domain) as senders
     from blocked_domains b where b.mail_account_id = $1 order by b.domain`,
    [accountId],
  );
  return rows.map((row) => ({ domain: row.domain, createdAt: row.created_at, senders: row.senders }));
}

export type BlockResult = { ok: true; domain: string; added: boolean } | { ok: false; error: string };

export async function blockDomain(db: Db, account: { id: string; email: string }, input: string): Promise<BlockResult> {
  const domain = cleanDomain(input);
  if (!domain) return { ok: false, error: "Enter a domain such as shop.example." };
  if (isPublicMailDomain(domain)) return { ok: false, error: `${domain} is a mail service many people use. Blocking all of it would hide mail from people you know. Block single senders on the Senders screen instead.` };
  if (domain === senderDomain(account.email)) return { ok: false, error: "That is your own domain." };
  return db.tx(async (tx) => {
    await lock(tx, account.id);
    const [held] = await tx.query<{ n: number }>("select count(*)::int as n from blocked_domains where mail_account_id = $1 and domain <> $2", [account.id, domain]);
    if (held!.n >= MAX_BLOCKED_DOMAINS) return { ok: false, error: `You can block up to ${MAX_BLOCKED_DOMAINS} domains. Remove one first.` };
    const added = await tx.query("insert into blocked_domains (mail_account_id, domain) values ($1, $2) on conflict do nothing returning domain", [account.id, domain]);
    await writeRule(tx, account.id);
    return { ok: true, domain, added: added.length > 0 };
  });
}

export async function unblockDomain(db: Db, accountId: string, domain: string): Promise<boolean> {
  return db.tx(async (tx) => {
    await lock(tx, accountId);
    const gone = await tx.query("delete from blocked_domains where mail_account_id = $1 and domain = $2 returning domain", [accountId, domain]);
    if (gone.length) await writeRule(tx, accountId);
    return gone.length > 0;
  });
}

/** Trust an address: the cold email filter leaves it alone and a blocked domain does not apply to it. */
export async function trustSender(db: Db, accountId: string, email: string): Promise<boolean> {
  const added = await addColdAllowed(db, accountId, email);
  await syncBlockedDomains(db, accountId);
  return added;
}

/** Rebuild the rule from the two lists. Also turns it back on if it was switched off or deleted elsewhere. */
export async function syncBlockedDomains(db: Db, accountId: string): Promise<void> {
  await db.tx(async (tx) => {
    await lock(tx, accountId);
    await writeRule(tx, accountId);
  });
}

export async function blockedDomainsRuleState(db: Queryable, accountId: string): Promise<{ exists: boolean; enabled: boolean }> {
  const [rule] = await db.query<{ enabled: boolean }>("select enabled from rules where id = $1 and mail_account_id = $2", [blockedDomainsRuleId(accountId), accountId]);
  return { exists: Boolean(rule), enabled: rule?.enabled ?? false };
}

const lock = (tx: Queryable, accountId: string) => tx.query("select pg_advisory_xact_lock(hashtext($1))", [`blocked-domains:${accountId}`]);

async function writeRule(tx: Queryable, accountId: string): Promise<void> {
  const id = blockedDomainsRuleId(accountId);
  const domains = (await tx.query<{ domain: string }>("select domain from blocked_domains where mail_account_id = $1 order by domain", [accountId])).map((row) => row.domain);
  if (domains.length === 0) {
    await tx.query("delete from rules where id = $1 and mail_account_id = $2", [id, accountId]);
    return;
  }
  const trusted = await tx.query<{ email: string }>("select email from cold_email_allowed where mail_account_id = $1 and split_part(email, '@', 2) = any($2) order by email limit 500", [accountId, domains]);
  const rules = await tx.query<{ id: string; name: string; position: number }>("select id, name, position from rules where mail_account_id = $1", [accountId]);
  const existing = rules.find((rule) => rule.id === id);
  let name = existing?.name ?? BLOCKED_DOMAINS_RULE;
  if (!existing) for (let n = 2; rules.some((rule) => rule.name === name); n++) name = `${BLOCKED_DOMAINS_RULE} (${n})`;
  await upsertRule(tx, accountId, {
    id, name, enabled: true, kind: "standard", instructions: null,
    conditions: { from: domains.map((domain) => `@${domain}`).join(", "), ...(trusted.length ? { notFrom: trusted.map((row) => row.email).join(", ") } : {}) },
    matchMode: "all", trustLevel: "auto_reversible",
    actions: [{ type: "label", params: { label: BLOCKED_DOMAINS_LABEL } }, { type: "archive" }],
    leadSource: null, position: existing ? undefined : Math.min(0, ...rules.map((rule) => rule.position)) - 1,
  });
}
