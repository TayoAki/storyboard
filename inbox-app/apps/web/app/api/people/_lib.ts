import { getDb, PeopleError, SequenceInvalid, type Db, type MailAccount } from "@app/db";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { currentUser, requireAccount } from "@/lib/account";
import { readBody } from "@/lib/files";

/**
 * Shared by the people, leads and sequences routes: find the mailbox and who
 * is asking, and turn a refusal into its plain message. Each route calls
 * devAccessDenied() itself, first.
 */
export type RouteContext = { db: Db; account: MailAccount; accountId: string; userId: string | null };
export async function peopleRoute(run: (context: RouteContext) => Promise<unknown>): Promise<Response> {
  const [account, user] = [await requireAccount(), await currentUser()];
  try {
    const result = await run({ db: getDb(), account, accountId: account.id, userId: user?.id ?? null });
    return result instanceof Response ? result : NextResponse.json({ ok: true, ...(result as object) });
  } catch (error) {
    if (error instanceof SequenceInvalid) return NextResponse.json({ error: error.message, issues: error.issues }, { status: error.status });
    if (error instanceof PeopleError) return NextResponse.json({ error: error.message, ...(error.field ? { field: error.field } : {}) }, { status: error.status });
    throw error;
  }
}

/** The request's JSON, checked. A body that is too big, not JSON, or not what was asked for is refused in the given words. */
export async function body<T>(request: Request, schema: z.ZodType<T>, problem: string, maxBytes = 300_000): Promise<T> {
  const raw = await readBody(request, maxBytes);
  if (!raw) throw new PeopleError("That is too much at once.", 413);
  let json: unknown = null;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    // Not JSON: refused below.
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new PeopleError(problem, 400);
  return parsed.data;
}

export type IdContext = { params: Promise<{ id: string }> };

export const csvFile = (name: string, csv: string) =>
  new NextResponse(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
