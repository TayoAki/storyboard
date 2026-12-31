import { readSearch, type SearchFields } from "@app/core";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { refuse } from "@/components/compose/server";

/** The request's JSON, checked, or the refusal to send back. */
export async function readInput<T>(request: Request, schema: z.ZodType<T>, problem: string): Promise<{ value: T } | { refused: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? { value: parsed.data } : { refused: refuse(400, problem) };
}

/** Search fields from a request body. The first thing wrong with them is the refusal. */
export function readFields(raw: unknown): { fields: SearchFields } | { refused: NextResponse } {
  const { fields, problems } = readSearch(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {});
  return problems.length > 0 ? { refused: refuse(400, problems[0]!.message, { problems }) } : { fields };
}

/** The answer to a saved thing: its id, a refusal, or "not found" for one that is not in this mailbox. */
export const saved = (result: { ok: true; id: string } | { ok: false; error: string } | null, missing: string) =>
  result === null ? refuse(404, missing) : result.ok ? NextResponse.json({ ok: true, id: result.id }) : refuse(400, result.error, "field" in result && result.field ? { field: result.field } : {});
