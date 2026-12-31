import { formatBytes } from "@app/core";
import { addLibraryFile, getDb, LIBRARY_LIMITS } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody } from "@/lib/files";

/** Add a file to the library: the file is the request body, its name is in the address. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const content = await readBody(request, LIBRARY_LIMITS.file);
  if (!content) return NextResponse.json({ error: `That file is too large. A file here can be up to ${formatBytes(LIBRARY_LIMITS.file)}.` }, { status: 413 });
  const added = await addLibraryFile(getDb(), { accountId: account.id, name: new URL(request.url).searchParams.get("name"), type: request.headers.get("content-type"), content });
  return added.ok ? NextResponse.json({ ok: true, id: added.id }) : NextResponse.json({ error: added.error }, { status: 400 });
}
