import { getDb, listCleanupMatches } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refused } from "../../../schema";

const schema = z.object({ offset: z.coerce.number().int().min(0).max(1_000_000).default(0), limit: z.coerce.number().int().min(1).max(200).default(50), sender: z.string().max(254).optional() });

/** A page of the conversations a preview found, oldest first. `sender` narrows it to one address. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const query = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return refused(query.error);
  const page = await listCleanupMatches(getDb(), (await requireAccount()).id, (await params).id, query.data);
  return page ? NextResponse.json(page) : NextResponse.json({ error: "Preview not found" }, { status: 404 });
}
