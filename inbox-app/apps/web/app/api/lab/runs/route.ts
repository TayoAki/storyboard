import { createLabRun, getDb, LAB_MAX_MESSAGES, LAB_MIN_MESSAGES } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { loadRuns } from "@/app/lab/_data";

const ruleId = z.string().min(1).max(100).nullish();

const schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("custom"),
    ruleId,
    email: z.object({
      from: z.string().trim().email("Enter the sender's email address").max(254),
      fromName: z.string().trim().max(100).optional(),
      subject: z.string().trim().max(300),
      body: z.string().max(20000),
      authPass: z.boolean(),
    }),
  }),
  z.object({ kind: z.literal("message"), ruleId, messageId: z.string().min(1).max(300) }),
  z.object({
    kind: z.literal("recent"),
    ruleId,
    limit: z.number().int().min(LAB_MIN_MESSAGES, `Choose at least ${LAB_MIN_MESSAGES} emails`).max(LAB_MAX_MESSAGES, `Choose at most ${LAB_MAX_MESSAGES} emails`),
  }),
]);

/** Past dry runs with their settings and totals, newest first. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ runs: await loadRuns((await requireAccount()).id) });
}

/** Start a dry run. The worker does the work; the caller polls the run. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((issue) => issue.message).join(". ") }, { status: 400 });
  const account = await requireAccount();
  const created = await createLabRun(getDb(), account.id, parsed.data);
  if ("error" in created) return NextResponse.json({ error: created.error }, { status: 409 });
  return NextResponse.json({ ok: true, id: created.id });
}
