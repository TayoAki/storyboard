import { AssistantError, aiConfigFromEnv, chatReply, draftRule, type ChatFact, type ChatRule, type LlmConfig } from "@app/ai";
import {
  CHAT_JOB, DRAFT_JOB, finishReply, finishRuleDraft, gatherMailFacts, getPendingReply, listMessages, listRules,
  type AnswerFact, type MailFact, type RuleDraftRow,
} from "@app/db";
import { registerHandler } from "../hooks";

/**
 * Rule drafting and the assistant chat. Both jobs only read the account's data
 * and write a suggestion into the assistant's own tables. Neither touches a
 * rule or a mailbox: the user applies a suggestion through the rules API.
 */

type AssistantAi = LlmConfig & { model: string };
let override: AssistantAi | null = null;
/** Tests point the assistant at a stubbed endpoint. Pass null to go back to the environment. */
export function configureAssistant(config: AssistantAi | null): void {
  override = config;
}
function assistantAi(): AssistantAi {
  if (override) return override;
  const env = aiConfigFromEnv();
  return { baseUrl: env.baseUrl, apiKey: env.apiKey, model: process.env.AUTHORING_MODEL ?? env.draftModel };
}

/** A sentence the user can act on. Details of the failure stay in the worker log. */
function readable(error: unknown): string {
  if (error instanceof AssistantError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  console.error("[assistant]", message);
  const status = /Model request failed \((\d+)\)/.exec(message)?.[1];
  if (status === "401" || status === "403") return "The AI service refused the request. Check the model key in the worker's settings.";
  if (status === "429") return "The AI service is busy or over its limit. Wait a moment and try again.";
  if (status) return `The AI service returned an error (${status}). Try again in a moment.`;
  return "The AI service could not be reached. Try again in a moment.";
}

const SOURCE: Record<string, string> = { static: "a fixed condition", pattern: "a learned pattern", model: "the AI" };
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text).replace(/\s+/g, " ");

function actionText(action: MailFact["actions"][number]): string {
  const what = action.type === "label" ? `label "${short(action.params.label ?? "", 40)}"` : action.type === "forward" ? `forward to ${action.params.to ?? "?"}` : action.type;
  const state = action.undone ? "undone by the user" : action.status === "applied" ? "done" : action.status.replace("_", " ");
  return `${what}: ${state} (${short(action.error ?? action.policyReason, 90)})`;
}

/** One line per email, small enough that a dozen fit in the prompt. */
export function factLine(fact: MailFact, newest = false): string {
  const matched = fact.ruleName
    ? `rule "${short(fact.ruleName, 60)}" matched by ${SOURCE[fact.source ?? ""] ?? "unknown"}${fact.source === "model" && fact.confidence != null ? ` (confidence ${Number(fact.confidence).toFixed(2)})` : ""}`
    : "no rule matched";
  return [
    ...(newest ? ["the newest email"] : []),
    fact.at.toISOString().slice(0, 16).replace("T", " "),
    `from ${short(fact.from, 80)}`,
    `subject "${short(fact.subject, 120)}"`,
    matched,
    `why: ${short(fact.reason, 200)}`,
    `result: ${fact.status.replace("_", " ")}`,
    fact.actions.length ? `actions: ${fact.actions.map(actionText).join("; ")}` : "no actions",
  ].join(" | ");
}

registerHandler(DRAFT_JOB, async (engine, job) => {
  const { db } = engine;
  const draftId = String(job.payload.draftId);
  const draft = (await db.query<RuleDraftRow & { mail_account_id: string }>("select * from rule_drafts where id = $1 and status = 'working'", [draftId]))[0];
  if (!draft) return;
  try {
    const previous = draft.previous_id
      ? (await db.query<RuleDraftRow>("select proposal from rule_drafts where id = $1 and mail_account_id = $2", [draft.previous_id, draft.mail_account_id]))[0]
      : undefined;
    const rules = await listRules(db, draft.mail_account_id);
    const ai = assistantAi();
    const result = await draftRule(ai, {
      model: ai.model,
      request: draft.request,
      feedback: draft.feedback,
      previous: previous?.proposal?.rule ?? null,
      existingNames: rules.map((rule) => rule.name),
    });
    await finishRuleDraft(db, draftId, { proposal: result.proposal, usage: result.usage });
  } catch (error) {
    await finishRuleDraft(db, draftId, { error: readable(error) });
  }
});

registerHandler(CHAT_JOB, async (engine, job) => {
  const { db } = engine;
  const pending = await getPendingReply(db, String(job.payload.messageId));
  if (!pending) return;
  try {
    const history = (await listMessages(db, pending.thread_id))
      .filter((message) => message.status === "done" && message.content)
      .map((message) => ({ role: message.role, content: message.content }));
    const question = [...history].reverse().find((turn) => turn.role === "user")?.content ?? "";

    const stored = (await listRules(db, pending.mail_account_id)).slice(0, 30);
    const rules: ChatRule[] = stored.map(({ id, position: _position, ...rule }, index) => ({ ref: `R${index + 1}`, id, rule }));
    const mail = await gatherMailFacts(db, pending.mail_account_id, question);
    const newest = Math.max(...mail.map((fact) => fact.at.getTime()));
    const facts: ChatFact[] = mail.map((fact, index) => ({ ref: `E${index + 1}`, text: factLine(fact, fact.at.getTime() === newest) }));

    const ai = assistantAi();
    const result = await chatReply(ai, { model: ai.model, history, rules, facts });

    const used: AnswerFact[] = result.factsUsed.flatMap((ref): AnswerFact[] => {
      const rule = rules.find((entry) => entry.ref === ref);
      if (rule) return [{ ref, kind: "rule", title: rule.rule.name, detail: rule.rule.enabled ? "Rule, on" : "Rule, off" }];
      const fact = mail[facts.findIndex((entry) => entry.ref === ref)];
      if (!fact) return [];
      const did = fact.actions.filter((action) => action.status === "applied" && !action.undone).map((action) => action.type.replace("_", " "));
      return [{
        ref, kind: "email", title: short(fact.subject, 120), at: fact.at.toISOString(),
        detail: [`from ${fact.from}`, fact.ruleName ? `rule “${fact.ruleName}”` : "no rule matched", did.length ? did.join(", ") : fact.status.replace("_", " ")].join(" · "),
      }];
    });
    await finishReply(db, pending.id, { content: result.reply, facts: used, notes: result.notes, proposals: result.proposals, usage: result.usage });
  } catch (error) {
    await finishReply(db, pending.id, { error: readable(error) });
  }
});
