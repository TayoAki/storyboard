import { exportAccountData, getDb, REDACTED } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { confirmFirst } from "@/lib/security/person";

export const dynamic = "force-dynamic";

/** Everything stored for the current account, as one JSON file. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const unconfirmed = await confirmFirst();
  if (unconfirmed) return unconfirmed;
  const data = await exportAccountData(getDb(), account.id);
  if (!data) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  // A fingerprint of a key is no use to its reader, and has no place in a file people pass on.
  for (const rows of Object.values(data.tables)) for (const row of rows) for (const key of Object.keys(row)) if (key.endsWith("_hash") && row[key] !== null) row[key] = REDACTED;
  const day = data.exportedAt.slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="inbox-app-export-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}
