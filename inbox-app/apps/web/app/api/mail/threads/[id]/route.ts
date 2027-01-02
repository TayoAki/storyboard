import { getDb, getMailThread } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../../_lib";

export const dynamic = "force-dynamic";

/** One conversation: its messages in order, its unsent drafts, and what the app decided about it. Read-only. With `?trash=1`: what of it is in the trash. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  if (!id || id.length > 300) return NextResponse.json({ error: "That conversation was not found in this mailbox." }, { status: 404 });
  try {
    const found = await getMailThread(getDb(), await requireAccount(), id, { trashed: new URL(request.url).searchParams.get("trash") === "1" });
    if (!found) return NextResponse.json({ error: "That conversation was not found in this mailbox." }, { status: 404 });
    return NextResponse.json(found, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
