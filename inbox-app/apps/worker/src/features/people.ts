import type { Message } from "@app/core";
import { createLeadFromRule, enrollFromRule, failPeopleScan, getAccount, PEOPLE_JOBS, recordPeopleMessage, runPeopleScan } from "@app/db";
import { readOnly } from "@app/mail";
import { onMessage, registerHandler, type MessageContext } from "../hooks";

/** People and leads: notes who each email was with, and turns what a lead rule found into a lead. Reads the mailbox, never changes it. */

onMessage("people", async ({ engine, account, message }) => {
  await recordPeopleMessage(engine.db, account.id, account.email, message);
});

/**
 * May sequences send to this lead by themselves? The same conditions as the
 * lead rule's own email: a rule allowed to send, matched by its fixed
 * conditions, on an email whose sender was verified.
 */
function trustedLead(plan: MessageContext["plan"], message: Message, ruleId: string): boolean {
  if (!plan?.matched) return false;
  const match = (plan.matches ?? [plan]).find((entry) => entry.rule.id === ruleId);
  return Boolean(match && match.source === "static" && match.rule.trustLevel === "auto_all" && message.authPass);
}

onMessage("leads", async ({ engine, account, message, plan }) => {
  if (message.isOutbound || !plan?.matched || !plan.lead) return;
  const { lead } = plan;
  // The rule whose lead it is: the one that asked for the lead email, also when that email is not sent.
  const ruleId = plan.actions.find((action) => action.type === "send_lead_email" && action.params.to?.toLowerCase() === lead.email.toLowerCase())?.ruleId;
  const rule = (plan.matches ?? [plan]).find((entry) => entry.rule.id === ruleId)?.rule;
  if (!rule || lead.email.toLowerCase() === account.email.toLowerCase()) return;
  const made = await createLeadFromRule(engine.db, account.id, {
    messageId: message.id, email: lead.email, name: lead.name, company: lead.company, ruleId: rule.id, ruleName: rule.name, at: message.receivedAt, trusted: trustedLead(plan, message, rule.id),
  });
  if (made.made) await enrollFromRule(engine.db, account.id, rule.id, made.contactId, made.leadId);
});

registerHandler(PEOPLE_JOBS.scan, async (engine, job) => {
  const { accountId, scanId } = job.payload as { accountId: string; scanId: string };
  const account = await getAccount(engine.db, accountId);
  if (!account) return;
  if (account.status !== "active") return void (await failPeopleScan(engine.db, scanId, "The mailbox is not connected."));
  try {
    await runPeopleScan(engine.db, readOnly(engine.providerFor(account)), account, scanId, { beat: () => engine.db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]) });
  } catch (error) {
    if (job.attempts < job.max_attempts) throw error;
    await failPeopleScan(engine.db, scanId, `The mailbox could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
});
