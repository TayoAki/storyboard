import { ASSISTANT_DAILY_LIMIT, assistantCallsToday, getDb } from "@app/db";
import { NextResponse } from "next/server";
import type { z } from "zod";

export type IdCtx = { params: Promise<{ id: string }> };

export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const notFound = () => fail("Not found", 404);

/** Parse a JSON body against a schema; returns the first problem in plain words on failure. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<{ data: T; error?: undefined } | { data?: undefined; error: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (parsed.success) return { data: parsed.data };
  const issue = parsed.error.issues[0];
  return { error: fail(issue?.message ?? "Invalid request") };
}

/** Every assistant request costs a model call, so each account gets a daily ceiling. */
export async function overDailyLimit(accountId: string): Promise<NextResponse | null> {
  if ((await assistantCallsToday(getDb(), accountId)) < ASSISTANT_DAILY_LIMIT) return null;
  return fail(`You have reached today's limit of ${ASSISTANT_DAILY_LIMIT} assistant requests. Try again tomorrow, or create the rule by hand on the Rules screen.`, 429);
}
