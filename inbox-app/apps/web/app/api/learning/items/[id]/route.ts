import { acceptLearning, dismissLearning, getDb, reopenLearning, undoLearning } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const schema = z.object({ decision: z.enum(["accept", "dismiss", "undo", "reopen"]) });
const RUN = { accept: acceptLearning, dismiss: dismissLearning, undo: undoLearning, reopen: reopenLearning } as const;

/** Decide about one suggestion, or take back something learned. The server works the suggestion out again before acting on it. */
export const POST = ruleChange(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say whether to accept, dismiss, undo or reopen it." }, { status: 400 });
  const result = await RUN[parsed.data.decision](getDb(), (await requireAccount()).id, (await params).id);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: result.code === "not_found" ? 404 : 409 });
});
