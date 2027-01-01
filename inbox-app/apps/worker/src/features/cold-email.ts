import { aiConfigFromEnv, judgeColdEmail, type ColdJudgement } from "@app/ai";
import { coldExclusion, isPublicMailDomain, senderDomain, type Message, type RuleCheck } from "@app/core";
import {
  COLD_INSTRUCTIONS, COLD_REVERT_JOB, cancelScheduledAction, coldActionsToRevert, coldConversations, coldRecords, coldRuleId, earlierColdVerdict, getAccount, isAutomatedAddress,
  loadEngineSettings, recordColdCheck, rejectAction, type MailAccount, type NewColdCheck,
} from "@app/db";
import { readOnly, type MailReader } from "@app/mail";
import { undoAction } from "../execute";
import { onMessage, registerHandler, registerMessageEnricher } from "../hooks";
import type { Engine } from "../pipeline";
import { trackAfterCold } from "./reply-tracking";

/**
 * The cold-email filter. The rule is an ordinary one; this gives it its own
 * check, which the engine calls only when the search reaches the rule. Facts
 * come first and settle most mail; a model is asked only about strangers.
 */

export type ColdModel = (message: Message, context: { ownerEmail: string; description: string | null }, classifyModel: string) => Promise<ColdJudgement>;
let override: ColdModel | null = null;
/** Swap the model step (tests use a stub). Pass null to go back to the configured model. */
export function setColdModel(next: ColdModel | null): void {
  override = next;
}
const configured: ColdModel = (message, context, classifyModel) => {
  const config = aiConfigFromEnv();
  return judgeColdEmail({ ...config, classifyModel: classifyModel || config.classifyModel }, message, context);
};

type Verdict = Pick<NewColdCheck, "verdict" | "decidedBy" | "code" | "kind" | "reasons" | "confidence" | "model">;
/** What a check found, kept until the message hook stores it. Dry runs never reach the hook, so they store nothing. */
const verdicts = new WeakMap<() => Promise<RuleCheck>, Verdict>();

/** Most conversations opened to see whom the user wrote to. */
const MAX_THREADS = 5;

/**
 * An address the user has written to, from the mailbox itself: the sender, or
 * at a company domain anybody there. Being on the same conversation is not
 * enough (the user may have forwarded their mail to a colleague), so the
 * recipients of the user's own messages are read.
 */
export async function findWrittenTo(mail: MailReader, email: string, domain: string | null): Promise<string | null> {
  const wanted = (address: string) => address.toLowerCase() === email || (domain !== null && senderDomain(address) === domain);
  const page = await mail.listThreads({ view: "sent", query: domain ?? email, limit: 50 });
  let found: string | null = null;
  for (const thread of page.threads.filter((candidate) => candidate.participants.some((person) => wanted(person.email))).slice(0, MAX_THREADS)) {
    const { messages } = await mail.getThread(thread.threadId);
    const recipients = messages.filter((message) => message.isOutbound).flatMap((message) => [...message.to, ...(message.cc ?? [])]).map((address) => address.toLowerCase());
    if (recipients.includes(email)) return email;
    found ??= recipients.find(wanted) ?? null;
  }
  return found;
}

async function check(engine: Engine, account: MailAccount, message: Message): Promise<{ verdict: Verdict | null; answer: RuleCheck }> {
  const { db } = engine;
  const fixed = (code: string, reason: string) => ({
    verdict: { verdict: "not_cold" as const, decidedBy: "fixed" as const, code, kind: null, reasons: [reason], confidence: null, model: null },
    answer: { outcome: "no" as const, source: "static" as const, reason, confidence: 1 },
  });

  const email = message.from.email.trim().toLowerCase();
  const company = senderDomain(email);
  const domain = company && !isPublicMailDomain(company) ? company : null;
  const records = await coldRecords(db, account.id, email, domain);
  const facts = { ...records, ownerEmail: account.email, automatedAddress: isAutomatedAddress(email) };
  // The mailbox is searched only when nothing the app already knows settles it.
  const settled = coldExclusion(message, facts) ?? coldExclusion(message, { ...facts, writtenTo: await findWrittenTo(readOnly(engine.providerFor(account)), email, domain) });
  if (settled) return fixed(settled.code, settled.reason);

  const earlier = await earlierColdVerdict(db, account.id, email, message.id);
  if (earlier?.kind === "marked") {
    const reason = "You marked an earlier email from them as cold";
    return { verdict: { verdict: "cold", decidedBy: "user", code: null, kind: null, reasons: [reason], confidence: null, model: null }, answer: { outcome: "match", source: "pattern", reason, confidence: 1 } };
  }
  if (earlier) {
    const reasons = ["An earlier email from them was judged to be cold", ...earlier.reasons].slice(0, 4);
    return {
      verdict: { verdict: "cold", decidedBy: "earlier", code: null, kind: earlier.coldKind, reasons, confidence: earlier.confidence, model: null },
      answer: { outcome: "match", source: "model", reason: reasons[0]!, confidence: earlier.confidence },
    };
  }

  const settings = await loadEngineSettings(db, account.id, engine.deploymentModels ?? { classifyModel: "", draftModel: "" });
  if (settings.overBudget) return { verdict: null, answer: { outcome: "undecided", source: "model", reason: settings.overBudgetWhy!, confidence: 0 } };
  const [rule] = await db.query<{ instructions: string | null }>("select instructions from rules where id = $1", [coldRuleId(account.id)]);
  const description = rule?.instructions && rule.instructions !== COLD_INSTRUCTIONS ? rule.instructions : null;
  const judged = await (override ?? configured)(message, { ownerEmail: account.email, description }, settings.classifyModel);
  return {
    verdict: { verdict: judged.cold ? "cold" : "not_cold", decidedBy: "model", code: null, kind: judged.kind, reasons: judged.reasons, confidence: judged.confidence, model: judged.usage?.model ?? null },
    answer: { outcome: judged.cold ? "match" : "no", source: "model", reason: judged.reasons.join(" ") || "Judged to be cold outreach", confidence: judged.confidence, usage: judged.usage },
  };
}

registerMessageEnricher("cold-email", async ({ engine, account, message }) => {
  if (message.isOutbound) return {};
  const run = async (): Promise<RuleCheck> => {
    const { verdict, answer } = await check(engine, account, message);
    if (verdict) verdicts.set(run, verdict);
    return answer;
  };
  return { ruleChecks: { [coldRuleId(account.id)]: run } };
});

onMessage("cold-email", async ({ engine, account, message, decisionId, plan }) => {
  const run = message.ruleChecks?.[coldRuleId(account.id)];
  const verdict = run && verdicts.get(run);
  if (!verdict) return;
  const acted = Boolean(plan?.matched && (plan.matches ?? [plan]).some((match) => match.rule.id === coldRuleId(account.id)));
  await recordColdCheck(engine.db, {
    ...verdict, accountId: account.id, messageId: message.id, decisionId, acted,
    email: message.from.email.trim().toLowerCase(), name: message.from.name ?? null, subject: message.subject,
  });
});

/**
 * "Not cold": take back what the filter did to this sender's mail. Each step
 * is safe to repeat, so a failure is retried by the queue. An action still
 * running is waited for, because it would otherwise land after its own undo.
 */
registerHandler(COLD_REVERT_JOB, async (engine, job) => {
  const { accountId, email } = job.payload as { accountId: string; email: string };
  const account = await getAccount(engine.db, accountId);
  if (!account) return;
  const problems: string[] = [];
  for (const action of await coldActionsToRevert(engine.db, accountId, email)) {
    try {
      if (action.status === "awaiting_approval") await rejectAction(engine.db, action.id);
      else if (action.status === "scheduled") await cancelScheduledAction(engine.db, action.id);
      else if (action.status === "applied" && action.undoable) await undoAction(engine, { actionId: action.id });
      else if (action.status === "pending" || action.status === "executing") problems.push("An action was still running");
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  for (const { messageId, threadId } of await coldConversations(engine.db, accountId, email)) {
    try {
      await trackAfterCold(engine, account, messageId, threadId);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (problems.length > 0) throw new Error(`Could not take back everything: ${problems[0]}`);
});
