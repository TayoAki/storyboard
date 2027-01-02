import { getDb, getLook, requestLook } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, id, readBody, refuse } from "../shared";

export const dynamic = "force-dynamic";

/** Ask for the folders in the drive. The worker looks; GET gives what it found. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ parent: id.nullable() }));
  return body.ok ? answer(await requestLook(getDb(), account.id, body.data.parent)) : body.response;
}
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const look = await getLook(getDb(), account.id, (new URL(request.url).searchParams.get("id") ?? "").slice(0, 100));
  return look ? NextResponse.json({ folders: look.folders, error: look.error }, { headers: { "cache-control": "no-store" } }) : refuse(404, "That look was not found.");
}
