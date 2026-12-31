import { deleteDigest, getDb, getDigestDefinition, updateDigest, type SaveDigestResult } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rulesDb } from "@/app/api/rules/shared";
import { digestSchema } from "@/components/digest/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

type Ctx = { params: Promise<{ id: string }> };
const missing = () => NextResponse.json({ error: "This digest no longer exists." }, { status: 404 });
const answer = (result: SaveDigestResult) => (result.ok ? NextResponse.json({ ok: true, next: result.next }) : result.code === "not_found" ? missing() : NextResponse.json({ error: result.reason }, { status: 409 }));

/** Replace a digest's settings and move its scheduled run to match. */
export async function PUT(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = digestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings" }, { status: 400 });
  return answer(await updateDigest(await rulesDb(), (await requireAccount()).id, (await params).id, body.data));
}

/** Turn a digest on or off. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = z.strictObject({ enabled: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Say whether the digest is on or off." }, { status: 400 });
  const db = getDb();
  const account = await requireAccount();
  const current = await getDigestDefinition(db, account.id, (await params).id);
  return current ? answer(await updateDigest(await rulesDb(), account.id, current.id, { ...current, enabled: body.data.enabled })) : missing();
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteDigest(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : missing();
}
