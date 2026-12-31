import { cancelEvalRun, deleteEvalRun, getDb, getEvalRun, startEvalRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { evalsHidden, missing } from "@/components/evals/access";
import { devAccessDenied, requireAccount } from "@/lib/account";

type Context = { params: Promise<{ id: string }> };
const schema = z.object({ action: z.enum(["start", "cancel"]) });

export async function GET(_request: Request, { params }: Context) {
  const denied = devAccessDenied() ?? evalsHidden();
  if (denied) return denied;
  const account = await requireAccount();
  const run = await getEvalRun(getDb(), account.id, (await params).id);
  return run ? NextResponse.json({ run }) : missing();
}

/** Start (or continue) a run, or stop it. */
export async function POST(request: Request, { params }: Context) {
  const denied = devAccessDenied() ?? evalsHidden();
  if (denied) return denied;
  const account = await requireAccount();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say whether to start or stop the run." }, { status: 400 });
  const { id } = await params;
  const db = getDb();
  if (!(await getEvalRun(db, account.id, id))) return missing();
  const done = parsed.data.action === "start" ? await startEvalRun(db, account.id, id) : await cancelEvalRun(db, account.id, id);
  if (!done) return NextResponse.json({ error: parsed.data.action === "start" ? "This run is not waiting to start." : "This run has already ended." }, { status: 409 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied() ?? evalsHidden();
  if (denied) return denied;
  const account = await requireAccount();
  return (await deleteEvalRun(getDb(), account.id, (await params).id)) ? NextResponse.json({ ok: true }) : missing();
}
