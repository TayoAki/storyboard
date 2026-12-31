import { createDigest, getDb, listDigestDefinitions, upcomingDigests } from "@app/db";
import { NextResponse } from "next/server";
import { rulesDb } from "@/app/api/rules/shared";
import { digestSchema } from "@/components/digest/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The account's digests, each with its next run. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const db = getDb();
  const [digests, next] = await Promise.all([listDigestDefinitions(db, account.id), upcomingDigests(db, account.id)]);
  return NextResponse.json({ digests: digests.map((digest) => ({ ...digest, next: next.get(digest.id) ?? null })), recipient: account.email });
}

/** Create a digest and schedule it when it is on. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = digestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings" }, { status: 400 });
  const account = await requireAccount();
  const result = await createDigest(await rulesDb(), account.id, body.data);
  return result.ok ? NextResponse.json({ ok: true, id: result.digest.id, next: result.next }) : NextResponse.json({ error: result.reason }, { status: 409 });
}
