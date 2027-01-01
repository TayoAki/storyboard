import { browserPicture, decideBrowserStep, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** What the page looked like after a step. A picture of somebody else's page: it is never anything but an image. */
export async function GET(_request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, user } = await requireMember();
  const picture = await browserPicture(getDb(), account.id, user.id, (await params).id);
  if (!picture) return NextResponse.json({ error: "There is no picture of that step." }, { status: 404 });
  return new Response(new Uint8Array(picture), { headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, max-age=86400, immutable" } });
}

/** Answer the browser's question: may it do this one thing? */
export async function POST(request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = z.strictObject({ allow: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Answer with yes or no." }, { status: 400 });
  const { account, user } = await requireMember();
  const decided = await decideBrowserStep(getDb(), account.id, user.id, (await params).id, body.data.allow);
  return decided ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This question is no longer open." }, { status: 409 });
}
