import { bulkDecide, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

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
  const account = await requireAccount();
  const [result] = await bulkDecide(getDb(), account.id, [{ id, ...body.data }]);
  if (!result || result.outcome === "not_found") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (["approved", "rejected", "needs_second"].includes(result.outcome)) return NextResponse.json({ ok: true, ...(result.outcome === "needs_second" ? { outcome: result.outcome, message: result.message } : {}) });
  if (result.outcome === "not_allowed") return NextResponse.json({ error: result.message }, { status: 403 });
  return NextResponse.json({ error: "This action is no longer waiting for approval" }, { status: 409 });
}
