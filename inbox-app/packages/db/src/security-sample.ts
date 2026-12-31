import { randomUUID } from "node:crypto";
import { blockDomain, trustSender } from "./blocked-domains";
import type { Db } from "./db";

/**
 * Sample records for a test mailbox: older log entries, emails a model read,
 * a blocked domain and trusted addresses. Sign-in history and account events
 * are left alone: a security log with invented entries is worse than a short
 * one, and real ones appear as soon as someone signs in. Running it twice adds nothing.
 */
const DAY = 86_400_000;
const PEOPLE = [
  ["orders@fernlea-supplies.example", "Order 2291 has shipped", "Receipts", "Subject contains “shipped”", null],
  ["mira.oduya@harbourlight.example", "Could we move Thursday’s call?", "Needs an answer", "She asks for another time", "example-small-model"],
  ["news@papercraft-weekly.example", "This week: folding without glue", "Newsletters", "A mailing list", null],
  ["tomas@brightloom.example", "Question about your price list", "Needs an answer", "He asks what twenty seats cost", "example-small-model"],
  ["accounts@northquay.example", "Invoice for last month", "Receipts", "An invoice with an amount due", "example-small-model"],
  ["ines.valle@harbourlight.example", "Notes from the workshop", "Keep", "Shared notes, nothing to answer", "example-small-model"],
] as const;
const AGES = [2, 9, 40, 120, 210, 400, 480];

export async function fillSecuritySample(db: Db, account: { id: string; email: string }): Promise<number> {
  let added = 0;
  for (const [index, age] of AGES.entries()) {
    for (const [n, [from, subject, rule, reason, model]] of PEOPLE.entries()) {
      const at = new Date(Date.now() - age * DAY - n * 3600_000);
      const id = `dec_sample_${account.id}_${index}_${n}`;
      const made = await db.query(
        `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_name, source, reason, confidence, model, tokens_in, tokens_out, status, created_at, received_at)
         values ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'applied', $13, $13) on conflict do nothing returning id`,
        [id, account.id, `sample_sec_${index}_${n}`, from, subject, rule, model ? "ai" : "static", reason, model ? 0.9 : null, model, model ? 640 + n * 35 : 0, model ? 48 : 0, at],
      );
      if (!made.length) continue;
      added++;
      await db.query(
        `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, applied_at) values ($1, $2, 0, 'label', 1, $3, 'applied', 'Sample record', $4) on conflict do nothing`,
        [`act_sample_${account.id}_${index}_${n}`, id, JSON.stringify({ label: rule }), at],
      );
    }
  }
  for (const [age, title] of [[20, "Which rules handle receipts?"], [260, "Who writes to me most?"], [500, "Why was the invoice archived?"]] as const) {
    const id = `thr_sample_${account.id}_${age}`;
    const at = new Date(Date.now() - age * DAY);
    const made = await db.query("insert into assistant_threads (id, mail_account_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4) on conflict do nothing returning id", [id, account.id, title, at]);
    if (!made.length) continue;
    added++;
    await db.query("insert into assistant_messages (id, thread_id, role, content, status, created_at) values ($1, $2, 'user', $3, 'done', $4)", [`msg_${randomUUID()}`, id, title, at]);
    await db.query("insert into assistant_messages (id, thread_id, role, content, status, model, tokens_in, tokens_out, created_at) values ($1, $2, 'assistant', 'This is a sample answer.', 'done', 'example-small-model', 900, 60, $3)", [`msg_${randomUUID()}`, id, at]);
  }
  const blocked = await blockDomain(db, account, "prize-parade.example");
  if (blocked.ok && blocked.added) added++;
  for (const email of ["mira.oduya@harbourlight.example", "winner-support@prize-parade.example"]) if (await trustSender(db, account.id, email)) added++;
  return added;
}
