import { cancelCleanupRun, getCleanupRun, getDb, listCleanupRunItems, pauseCleanupRun, requestCleanupUndo, resumeCleanupRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refused } from "../../schema";

/** Progress of one run, with the conversations that were skipped, failed or could not be restored. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const account = await requireAccount();
  const run = await getCleanupRun(db, account.id, (await params).id);
  if (!run) return NextResponse.json({ error: "Cleanup not found" }, { status: 404 });
  // Up to 100 of each kind, so a long list of skipped conversations cannot hide a failure.
  const lists = await Promise.all(["failed", "undo_failed", "skipped"].map((status) => listCleanupRunItems(db, account.id, run.id, { statuses: [status], limit: 100 })));
  return NextResponse.json({ run, problems: lists.flatMap((list) => list ?? []) });
}

const schema = z.object({ do: z.enum(["pause", "resume", "cancel", "undo"]) }).strict();
const COMMANDS = { pause: pauseCleanupRun, resume: resumeCleanupRun, cancel: cancelCleanupRun, undo: requestCleanupUndo };
const NOT_NOW = {
  pause: "This cleanup is not running, so there is nothing to pause.",
  resume: "This cleanup is not paused.",
  cancel: "This cleanup has already stopped.",
  undo: "There is nothing to undo right now.",
};

/** Pause, resume, cancel or undo a run. Each only records the request; the worker acts on it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refused("Choose pause, resume, cancel or undo.");
  const db = getDb();
  const account = await requireAccount();
  const runId = (await params).id;
  if (!(await getCleanupRun(db, account.id, runId))) return NextResponse.json({ error: "Cleanup not found" }, { status: 404 });
  const done = await COMMANDS[body.data.do](db, { accountId: account.id, runId });
  return done ? NextResponse.json({ ok: true }) : refused(NOT_NOW[body.data.do], 409);
}
