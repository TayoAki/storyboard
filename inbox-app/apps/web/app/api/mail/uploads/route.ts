import { ATTACHMENT_LIMITS, formatBytes } from "@app/core";
import { getDb, saveUpload } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody } from "@/lib/files";

/**
 * Upload one file for an email being written: the file is the request body,
 * its name and the editor it belongs to are in the address. It is held for a
 * day at most, until it is on the draft (see /api/mail/draft-files).
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const query = new URL(request.url).searchParams;
  const content = await readBody(request, ATTACHMENT_LIMITS.file);
  if (!content) return refuse(413, `That file is too large. A file can be up to ${formatBytes(ATTACHMENT_LIMITS.file)}.`);
  const saved = await saveUpload(getDb(), { accountId: account.id, composerId: query.get("composerId") ?? "", name: query.get("name"), type: request.headers.get("content-type"), content });
  return saved.ok ? NextResponse.json({ ok: true, upload: saved.upload }) : refuse(400, saved.error);
}
