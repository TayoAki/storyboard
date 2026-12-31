import { getDb, readLibraryFile } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fileDownload } from "@/lib/files";

export const dynamic = "force-dynamic";

/** Download a file from the library. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const file = await readLibraryFile(getDb(), (await requireAccount()).id, (await params).id);
  return file ? fileDownload(file.name, file.content) : NextResponse.json({ error: "That file was not found." }, { status: 404 });
}
