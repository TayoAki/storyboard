import { CategoryError } from "@app/db";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { requireAccount } from "@/lib/account";

/** Shared by the category and cold-email routes: find the mailbox, read the body, and turn a CategoryError into its plain message. Each route calls devAccessDenied() itself, first. */
export async function withAccount(run: (accountId: string) => Promise<unknown>): Promise<Response> {
  try {
    const result = await run((await requireAccount()).id);
    return result instanceof Response ? result : NextResponse.json(result);
  } catch (error) {
    if (error instanceof CategoryError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/** The request's JSON, checked. Throws the given sentence as a 400. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>, problem: string): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new CategoryError(problem, 400);
  return parsed.data;
}

export type IdContext = { params: Promise<{ id: string }> };
