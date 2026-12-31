import { VALUE_SOURCES } from "@app/core";
import { NextResponse } from "next/server";
import { z } from "zod";

export type Ctx = { params: Promise<{ id: string }> };
export const refused = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const missing = (what: string) => refused(`That ${what} was not found.`, 404);

/** The answer of a command: its problem in plain words, or what it made. */
export const answer = (result: { ok: true } | { ok: false; error: string }) => NextResponse.json(result, { status: result.ok ? 200 : 400 });

/** The body, or null when it is not what the route expects. */
export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T> | null> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

export const NOT_UNDERSTOOD = "That request was not understood.";
/** By field name. Kept as entries of a plain record: the names are the tool's own. */
export const stepValues = z.record(z.string().max(64), z.object({ source: z.enum(VALUE_SOURCES), text: z.string().max(5000).optional() }).strict()).refine((values) => Object.keys(values).length <= 60);
