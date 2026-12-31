import { DraftingLimitError, type SavedReplyRow } from "@app/db";
import { FACT_LIMITS, PROFILE_LIMITS, REPLY_LIMITS, unknownPlaceholders } from "@app/core";
import { NextResponse } from "next/server";
import { z } from "zod";

export type IdCtx = { params: Promise<{ id: string }> };

export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const notFound = () => fail("Not found", 404);

/** Parse a JSON body against a schema; on failure answers 400 with the first problem in plain words and the field it belongs to. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<{ data: T; error?: undefined } | { data?: undefined; error: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (parsed.success) return { data: parsed.data };
  const issue = parsed.error.issues[0];
  return { error: NextResponse.json({ error: issue?.message ?? "Invalid request", field: issue?.path.join(".") || null }, { status: 400 }) };
}

/** Turns "too many" into a 409 the page can show; anything else is rethrown. */
export function limitResponse(error: unknown): NextResponse {
  if (error instanceof DraftingLimitError) return fail(error.message, 409);
  throw error;
}

const optionalText = (max: number, what: string) =>
  z.string().max(max, `Keep ${what} under ${max} characters`).nullish().transform((value) => value?.trim() || null);

export const profileSchema = z
  .object({
    enabled: z.boolean(),
    yourName: optionalText(PROFILE_LIMITS.yourName, "your name"),
    company: optionalText(PROFILE_LIMITS.company, "the company name"),
    greeting: optionalText(PROFILE_LIMITS.greeting, "the greeting"),
    signOff: optionalText(PROFILE_LIMITS.signOff, "the sign-off"),
    formality: z.enum(["formal", "neutral", "relaxed"]),
    length: z.enum(["short", "medium", "detailed"]),
    languages: z.array(z.string().trim().min(1).max(PROFILE_LIMITS.language, "A language name is too long")).max(PROFILE_LIMITS.languages, `List up to ${PROFILE_LIMITS.languages} languages`),
    neverSay: optionalText(PROFILE_LIMITS.neverSay, "“never say”"),
    about: optionalText(PROFILE_LIMITS.about, "“about you”"),
    signature: optionalText(PROFILE_LIMITS.signature, "the signature"),
    learnedStyle: optionalText(PROFILE_LIMITS.learnedStyle, "the style description"),
  })
  .partial();

export const replySchema = z
  .object({
    title: z.string().trim().min(1, "Give the reply a title").max(REPLY_LIMITS.title, `Keep the title under ${REPLY_LIMITS.title} characters`),
    body: z.string().trim().min(1, "Write the reply").max(REPLY_LIMITS.body, `Keep the reply under ${REPLY_LIMITS.body} characters`),
    tags: z.array(z.string().trim().min(1).max(REPLY_LIMITS.tag, "A tag is too long")).max(REPLY_LIMITS.tags, `Use up to ${REPLY_LIMITS.tags} tags`).default([]),
    useWhen: optionalText(REPLY_LIMITS.useWhen, "the “use when” note"),
  })
  .superRefine((value, ctx) => {
    const unknown = unknownPlaceholders(value.body);
    if (unknown.length) ctx.addIssue({ code: "custom", path: ["body"], message: `Unknown placeholder: {{${unknown[0]}}}. Use {{first_name}}, {{name}}, {{my_name}} or {{my_company}}.` });
  });

export const factSchema = z.object({
  title: z.string().trim().min(1, "Give the fact a title").max(FACT_LIMITS.title, `Keep the title under ${FACT_LIMITS.title} characters`),
  body: z.string().trim().min(1, "Write the fact").max(FACT_LIMITS.body, `Keep the fact under ${FACT_LIMITS.body} characters`),
  onlyIfAsked: z.boolean().default(false),
});

/** A saved reply as the API returns it. `id`, `title` and `body` are a contract other screens rely on. */
export const replyJson = (reply: SavedReplyRow) => ({
  id: reply.id, title: reply.title, body: reply.body, tags: reply.tags, useWhen: reply.useWhen, archived: reply.archivedAt !== null,
  draftUses: reply.draftUses, manualUses: reply.manualUses, lastUsedAt: reply.lastUsedAt, updatedAt: reply.updatedAt,
});
