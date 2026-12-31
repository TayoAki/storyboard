import type { TeamResult } from "@app/db";
import { NextResponse } from "next/server";
import type { z } from "zod";

const STATUS = { not_found: 404, not_allowed: 403, invalid: 400 } as const;
/** The answer for a team command: its data, or its refusal in plain words. */
export function answer(result: TeamResult<object>): NextResponse {
  return result.ok ? NextResponse.json(result, { headers: { "cache-control": "no-store" } }) : NextResponse.json({ error: result.error }, { status: STATUS[result.code] });
}

/** A body checked against a schema, or the 400 to send back. */
export async function readBody<T extends z.ZodType>(request: Request, schema: T, problem: string): Promise<{ data: z.output<T>; refused?: undefined } | { data?: undefined; refused: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? { data: parsed.data } : { refused: NextResponse.json({ error: problem }, { status: 400 }) };
}
