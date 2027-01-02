import { getDb, verifyTeamsNotice } from "@app/db";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const MOST = 64 * 1024;
/**
 * Where Microsoft says that something was written in somebody's chat with
 * themselves. Open to the internet by design. First it checks the address by
 * having its own words sent back; after that every notice carries a secret
 * that only it and this app know. A notice never brings the text: it only
 * makes the worker look.
 */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("validationToken");
  if (token !== null) return new Response(token.slice(0, 2000), { headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
  const raw = await request.text();
  let list: unknown;
  try {
    list = raw.length > MOST ? null : JSON.parse(raw)?.value;
  } catch {
    list = null;
  }
  for (const entry of Array.isArray(list) ? list.slice(0, 50) : []) {
    const { subscriptionId, clientState, lifecycleEvent } = (entry ?? {}) as Record<string, unknown>;
    if (typeof subscriptionId === "string" && typeof clientState === "string" && subscriptionId.length <= 200 && clientState.length <= 200) await verifyTeamsNotice(getDb(), { subscriptionId, clientState, lifecycle: typeof lifecycleEvent === "string" });
  }
  // The same answer to everybody: it does not tell a stranger whether they guessed something.
  return new NextResponse(null, { status: 202 });
}
