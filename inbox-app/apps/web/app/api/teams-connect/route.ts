import { changeTeams, getDb, mailboxHas, startTeams } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";

const schema = z.strictObject({ connectionId: z.string().min(1).max(100), on: z.boolean().optional(), every: z.boolean().optional() });
const no = (status: number, error: string) => NextResponse.json({ error }, { status });

/** Switch the assistant on or off in one's own Teams, and say what it listens to. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return no(400, "That request was not understood.");
  const { account, user } = await requireMember();
  const db = getDb();
  const who = { userId: user.id, mailboxId: account.id };
  const { connectionId, on, every } = body.data;
  if (on && !(await mailboxHas(db, account.id, "chat"))) return no(402, "Your plan does not include Teams.");
  const done = on ? await startTeams(db, who, connectionId) : await changeTeams(db, who, connectionId, { ...(on === false ? { live: false } : {}), ...(every === undefined ? {} : { every }) });
  return done.ok ? NextResponse.json({ ok: true }) : no(/not found/.test(done.error) ? 404 : 403, done.error);
}
