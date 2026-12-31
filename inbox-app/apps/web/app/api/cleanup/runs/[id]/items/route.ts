import { getDb, listCleanupRunItems } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refused } from "../../../schema";

const schema = z.object({
  status: z.enum(["done", "unchanged", "skipped", "failed", "not_run", "undone", "undo_failed", "pending"]).default("done"),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

/** The conversations of a run with one outcome, in the order the run works in. A conversation being changed right now counts as "pending". */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const query = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return refused("Choose which conversations to list.");
  const { status, offset, limit } = query.data;
  const items = await listCleanupRunItems(getDb(), account.id, (await params).id, { statuses: status === "pending" ? ["pending", "sent"] : [status], offset, limit });
  return items ? NextResponse.json({ items }) : NextResponse.json({ error: "Cleanup not found" }, { status: 404 });
}
