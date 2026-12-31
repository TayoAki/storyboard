import { formatBytes } from "@app/core";
import { getDb, listLibraryFiles } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The files in the user's own library, as choices for a rule that drafts a reply. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const files = await listLibraryFiles(getDb(), (await requireAccount()).id);
  return NextResponse.json({ choices: files.map((file) => ({ value: file.id, label: `${file.name} (${formatBytes(file.size)})` })) });
}
