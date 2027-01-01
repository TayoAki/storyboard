import { getBrowserRun, getDb, stopBrowserRun } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireMember } from "@/lib/account";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };
const missing = () => NextResponse.json({ error: "That browser task was not found." }, { status: 404 });

/** One browser task with its steps, to follow it. Only the person who started it sees it. */
export async function GET(_request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, user } = await requireMember();
  const found = await getBrowserRun(getDb(), account.id, user.id, (await params).id);
  if (!found) return missing();
  const { id, goal, status, found: answered, answer, error, createdAt } = found.run;
  const steps = found.steps.map((step) => ({ id: step.id, n: step.n, type: step.action.type, label: step.label, question: step.question, status: step.status, note: step.note, url: step.url, title: step.title, picture: step.picture }));
  return NextResponse.json({ run: { id, goal, status, found: answered, answer, error, createdAt }, steps }, { headers: { "cache-control": "no-store" } });
}

/** Stop it. A step already under way may still finish; nothing after it happens. */
export async function DELETE(_request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, user } = await requireMember();
  const stopped = await stopBrowserRun(getDb(), account.id, user.id, (await params).id);
  return stopped ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That task has already ended." }, { status: 409 });
}
