import { getDb, getLibraryFile, setFileRules } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ ruleIds: z.array(z.string().min(1).max(100)).max(200) });

/** Choose which rules attach this file to the replies they draft. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose the rules that should attach this file." }, { status: 400 });
  const account = await requireAccount();
  const { id } = await params;
  if (!(await getLibraryFile(getDb(), account.id, id))) return NextResponse.json({ error: "That file was not found." }, { status: 404 });
  const result = await setFileRules(getDb(), account.id, id, parsed.data.ruleIds);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 });
}
