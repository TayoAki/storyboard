import { exportAccountData, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Everything stored for the current account, as one JSON file. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const data = await exportAccountData(getDb(), account.id);
  if (!data) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const day = data.exportedAt.slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="inbox-app-export-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}
