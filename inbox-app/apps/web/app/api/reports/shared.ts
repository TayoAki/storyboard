import { NextResponse } from "next/server";
import type { z } from "zod";

/** The checked body, or the 400 to answer with. */
export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  const body = schema.safeParse(await request.json().catch(() => null));
  return body.success ? { ok: true, data: body.data } : { ok: false, response: NextResponse.json({ error: body.error.issues[0]?.message ?? "That could not be read." }, { status: 400 }) };
}
export const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });
export const STATUS = { invalid: 400, not_found: 404, name_taken: 409, too_many: 409, busy: 409 } as const;
export type IdContext = { params: Promise<{ id: string }> };
