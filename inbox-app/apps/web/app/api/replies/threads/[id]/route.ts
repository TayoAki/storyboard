import { closeReplyThread, getDb, reopenReplyThread, requestReplyRecheck, snoozeReplyThread } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const YEAR = 366 * 86_400_000;
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("done") }),
  z.object({ action: z.literal("not_needed"), neverTrackSender: z.boolean().default(false) }),
  z.object({ action: z.literal("snooze"), until: z.string().datetime({ offset: true }) }),
  z.object({ action: z.literal("wake") }),
  z.object({ action: z.literal("reopen"), state: z.enum(["needs_reply", "waiting", "unclassified"]) }),
  z.object({ action: z.literal("recheck") }),
]);

/** Change one tracked conversation. Only tracking data changes here; the mailbox is never touched. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That request was not understood." }, { status: 400 });
  const account = await requireAccount();
  const db = getDb();
  const input = parsed.data;
  const gone = () => NextResponse.json({ error: "That conversation is no longer on this list." }, { status: 409 });

  switch (input.action) {
    case "done":
      return (await closeReplyThread(db, account.id, id, "done")) ? NextResponse.json({ ok: true }) : gone();
    case "not_needed":
      return (await closeReplyThread(db, account.id, id, "not_needed", { neverTrackSender: input.neverTrackSender })) ? NextResponse.json({ ok: true }) : gone();
    case "snooze": {
      const until = new Date(input.until);
      const ahead = until.getTime() - Date.now();
      if (ahead <= 0) return NextResponse.json({ error: "Pick a time in the future." }, { status: 400 });
      if (ahead > YEAR) return NextResponse.json({ error: "Pick a time within the next year." }, { status: 400 });
      return (await snoozeReplyThread(db, account.id, id, until)) ? NextResponse.json({ ok: true }) : gone();
    }
    case "wake":
      return (await snoozeReplyThread(db, account.id, id, null)) ? NextResponse.json({ ok: true }) : gone();
    case "reopen":
      return (await reopenReplyThread(db, account.id, id, input.state)) ? NextResponse.json({ ok: true }) : gone();
    case "recheck":
      return (await requestReplyRecheck(db, account.id, id)) ? NextResponse.json({ ok: true }) : gone();
  }
}
