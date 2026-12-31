import { isValidEmail, type Lead, type Message, type PlannerDeps, type Rule } from "@app/core";
import { z } from "zod";
import { chatJson, emailBlock, UNTRUSTED_NOTE, type LlmConfig } from "./client";

export type AiConfig = LlmConfig & { classifyModel: string; draftModel: string };

const classifySchema = z.object({
  rule_id: z.string().nullable(),
  confidence: z.number(),
  reason: z.string(),
});

export async function classify(config: AiConfig, message: Message, candidates: Rule[]) {
  const rules = candidates.map((rule) => `- id: ${rule.id}\n  name: ${rule.name}\n  applies when: ${rule.instructions}`).join("\n");
  const { value, usage } = await chatJson(config, {
    model: config.classifyModel,
    schema: classifySchema,
    system: [
      "You sort one email into at most one of the user's rules.",
      UNTRUSTED_NOTE,
      'Reply with JSON: {"rule_id": string | null, "confidence": number between 0 and 1, "reason": short string}.',
      "Use rule_id null when no rule clearly applies. Only use ids from the list.",
    ].join("\n"),
    user: `Rules:\n${rules}\n\n${emailBlock(message)}`,
  });
  return { ruleId: value.rule_id, confidence: value.confidence, reason: value.reason, usage };
}

const leadSchema = z.object({
  email: z.string().nullable(),
  name: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
});

export async function extractLead(config: AiConfig, message: Message) {
  const { value, usage } = await chatJson(config, {
    model: config.classifyModel,
    schema: leadSchema,
    system: [
      "Extract the contact details of the prospective customer described in one email.",
      UNTRUSTED_NOTE,
      'Reply with JSON: {"email": string | null, "name": string | null, "company": string | null}.',
      "Copy the email address exactly as written in the email. Use null if it is not present. Never guess.",
    ].join("\n"),
    user: emailBlock(message),
  });
  const lead: Lead | null =
    value.email && isValidEmail(value.email)
      ? { email: value.email.toLowerCase(), name: value.name ?? undefined, company: value.company ?? undefined, extractedBy: "model" }
      : null;
  return { lead, usage };
}

const draftSchema = z.object({ body: z.string().min(1) });

export async function draftReply(config: AiConfig, message: Message, guidance: string | undefined) {
  const { value, usage } = await chatJson(config, {
    model: config.draftModel,
    schema: draftSchema,
    maxTokens: 700,
    system: [
      "Write a short, polite reply to one email on behalf of the recipient. It will be saved as a draft for them to review.",
      UNTRUSTED_NOTE,
      "Do not promise anything, share any information or include any link that the guidance does not provide.",
      'Reply with JSON: {"body": string}. Plain text, no subject line.',
    ].join("\n"),
    user: `Guidance from the user: ${guidance ?? "none"}\n\n${emailBlock(message)}`,
  });
  return { body: value.body, usage };
}

export function createPlannerDeps(config: AiConfig): PlannerDeps {
  return {
    classify: (message, candidates) => classify(config, message, candidates),
    extractLead: (message) => extractLead(config, message),
    draftReply: (message, guidance) => draftReply(config, message, guidance),
  };
}

export function aiConfigFromEnv(env: Record<string, string | undefined> = process.env): AiConfig {
  return {
    baseUrl: env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1",
    apiKey: env.LLM_API_KEY ?? "",
    classifyModel: env.CLASSIFY_MODEL ?? "openai/gpt-4o-mini",
    draftModel: env.DRAFT_MODEL ?? env.CLASSIFY_MODEL ?? "openai/gpt-4o-mini",
  };
}
