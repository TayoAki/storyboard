import { randomUUID } from "node:crypto";
import { isPublicMailDomain, senderDomain } from "@app/core";
import { refreshDecisionStatus } from "./commands";
import type { Db } from "./db";
import { addPattern, normalizePatternValue } from "./patterns";
import { enqueue } from "./queue";
import { applySenderAction, blockRuleId } from "./senders";

export const CORRECT_JOB = "correct-decision";
export const CORRECTED_REASON = "You said this was the wrong choice";

/** From now on: for this sender, for everyone at their company, or not at all. */
export type CorrectionReach = "sender" | "domain" | "once";
export type CorrectionResult =
  | { ok: true; /** Rules that no longer take these emails, and the one that does. */ never: string[]; always: string | null }
  | { ok: false; code: "not_found" | "not_applicable"; message: string };

const no = (code: "not_found" | "not_applicable", message: string): CorrectionResult => ({ ok: false, code, message });

/**
 * A person says what should have happened to an email: another rule
 * (`ruleId`), or none (null). Waiting and delayed actions of the wrong rules
 * are cancelled here; the worker then takes back what was done and does what
 * the right rule asks. With a reach, the rules learn it for later emails.
 */
export async function correctDecision(db: Db, accountId: string, decisionId: string, input: { ruleId: string | null; reach: CorrectionReach }): Promise<CorrectionResult> {
  const blockRule = blockRuleId(accountId);
  let unblock: string | null = null;
  const result = await db.tx(async (tx): Promise<CorrectionResult> => {
    const [decision] = await tx.query<{ id: string; from_email: string; message_id: string }>("select id, from_email, message_id from decisions where id = $1 and mail_account_id = $2 for update", [decisionId, accountId]);
    if (!decision) return no("not_found", "That email is no longer here.");
    const matches = await tx.query<{ rule_id: string | null; rule_name: string }>("select rule_id, rule_name from decision_matches where decision_id = $1 order by position", [decisionId]);
    const wrong = matches.filter((match) => match.rule_id !== input.ruleId || match.rule_id === null);
    if (input.ruleId ? wrong.length === 0 && matches.length > 0 : matches.length === 0) return no("not_applicable", "That is what the app did already.");
    let chosen: { id: string; name: string } | undefined;
    if (input.ruleId) {
      [chosen] = await tx.query<{ id: string; name: string }>("select id, name from rules where id = $1 and mail_account_id = $2 and enabled and kind = 'standard'", [input.ruleId, accountId]);
      if (!chosen || chosen.id === blockRule) return no("not_found", "That rule is no longer there, or it is switched off.");
    }

    const never: string[] = [];
    if (input.reach !== "once") {
      const domain = senderDomain(decision.from_email);
      if (input.reach === "domain" && isPublicMailDomain(domain)) return no("not_applicable", `Too many people write from ${domain}. Choose only this sender.`);
      const value = normalizePatternValue("from", input.reach === "domain" ? `@${domain}` : decision.from_email);
      if (!value.ok) return no("not_applicable", value.error);
      const living = await tx.query<{ id: string; name: string }>("select id, name from rules where mail_account_id = $1 and id = any($2) order by position", [accountId, wrong.flatMap((match) => match.rule_id ?? [])]);
      for (const rule of living) {
        never.push(rule.name);
        // The rule that hides senders holds a list, which is changed through the sender.
        if (rule.id === blockRule) unblock = decision.from_email.toLowerCase();
        else await addPattern(tx, accountId, { ruleId: rule.id, field: "from", value: value.value, exclude: true, source: "user" });
      }
      if (chosen) await addPattern(tx, accountId, { ruleId: chosen.id, field: "from", value: value.value, exclude: false, source: "user" });
    }

    await tx.query(
      `update actions_log set status = 'cancelled', policy_reason = $2, ask_reason = case when status = 'awaiting_approval' then coalesce(ask_reason, policy_reason) else ask_reason end
       where decision_id = $1 and status in ('awaiting_approval', 'scheduled') and ($3::text is null or rule_id is distinct from $3)`,
      [decisionId, CORRECTED_REASON, input.ruleId],
    );
    await tx.query("update decisions set corrected_at = now(), corrected_from = $2 where id = $1", [decisionId, matches.map((match) => match.rule_name).join(", ") || null]);
    await refreshDecisionStatus(tx, decisionId);
    await enqueue(tx, { type: CORRECT_JOB, key: `correct:${decisionId}:${randomUUID()}`, payload: { accountId, decisionId, ruleId: input.ruleId } });
    return { ok: true, never, always: input.reach === "once" ? null : (chosen?.name ?? null) };
  });
  if (result.ok && unblock) {
    const senders = await db.query<{ id: string }>("select id from senders where mail_account_id = $1 and email = $2", [accountId, unblock]);
    await applySenderAction(db, accountId, senders.map((sender) => sender.id), "unblock");
  }
  return result;
}

export type CorrectionOptions = {
  subject: string; from: string;
  /** The company's domain, or null when everyone may have an address there. */
  domain: string | null;
  /** The rules that matched, by name; the ones that still exist also by id. */
  used: { id: string | null; name: string }[];
  rules: { id: string; name: string; actions: { type: string; params?: Record<string, string> }[] }[];
};

/** What a person can choose from when they say the app chose wrong. */
export async function correctionOptions(db: Db, accountId: string, decisionId: string): Promise<CorrectionOptions | null> {
  const [decision] = await db.query<{ subject: string; from_email: string }>("select subject, from_email from decisions where id = $1 and mail_account_id = $2", [decisionId, accountId]);
  if (!decision) return null;
  const used = await db.query<{ id: string | null; name: string }>("select rule_id as id, rule_name as name from decision_matches where decision_id = $1 order by position", [decisionId]);
  const rules = await db.query<CorrectionOptions["rules"][number]>(
    "select id, name, actions from rules where mail_account_id = $1 and enabled and kind = 'standard' and id <> $2 order by position", [accountId, blockRuleId(accountId)],
  );
  const domain = senderDomain(decision.from_email);
  return { subject: decision.subject, from: decision.from_email.toLowerCase(), domain: domain && !isPublicMailDomain(domain) ? domain : null, used, rules };
}
