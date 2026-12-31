import { approveAction, getDb, rejectAction } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { ownsAction } from "@/lib/owned";

const schema = z.object({
  decision: z.enum(["approve", "reject"]),
  // Only the text can be edited. The recipient always stays what policy checked.
  edited: z.object({ subject: z.string().max(300).optional(), body: z.string().max(10000).optional() }).optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  if (!(await ownsAction(id))) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const db = getDb();
  const ok = body.data.decision === "approve" ? await approveAction(db, id, body.data.edited) : await rejectAction(db, id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This action is no longer waiting for approval" }, { status: 409 });
}
