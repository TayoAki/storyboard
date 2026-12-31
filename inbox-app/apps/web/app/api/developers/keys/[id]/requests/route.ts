import { getApiKey, getDb, listApiRequests } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { toRequestView } from "@/components/developers/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";

const query = z.object({ limit: z.coerce.number().int().min(1).max(500).optional() });

/** What a key asked for lately: time, method, path, status and duration. No bodies are kept. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "limit must be a number from 1 to 500." }, { status: 400 });
  const account = await requireAccount();
  const { id } = await params;
  const db = getDb();
  if (!(await getApiKey(db, account.id, id))) return NextResponse.json({ error: "That key no longer exists." }, { status: 404 });
  return NextResponse.json({ requests: (await listApiRequests(db, account.id, id, parsed.data.limit ?? 100)).map(toRequestView) });
}
