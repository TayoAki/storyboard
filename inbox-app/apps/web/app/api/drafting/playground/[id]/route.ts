import { getDb, getPlaygroundRun } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { notFound, type IdCtx } from "../../shared";

/** Polled while the worker writes the two drafts. */
export async function GET(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const run = await getPlaygroundRun(getDb(), (await requireAccount()).id, (await params).id);
  return run ? NextResponse.json({ run }) : notFound();
}
