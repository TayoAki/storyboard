import { getDb } from "@app/db";
import { NextResponse, type NextRequest } from "next/server";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { appOriginFromEnv } from "@/lib/auth/policy";
import { connectorFromEnv } from "@/lib/connect/composio";
import { beginConnection } from "@/lib/connect/flow";

/** Start connecting a Gmail mailbox: returns the address of Composio's hosted sign-in page for this person. */
export async function POST(request: NextRequest) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const connector = connectorFromEnv();
  if (!connector) return NextResponse.json({ error: "Connecting a real mailbox is not set up here (COMPOSIO_API_KEY is missing)." }, { status: 503 });
  try {
    const started = await beginConnection(getDb(), connector, { userId: session.user.id, appOrigin: appOriginFromEnv() ?? new URL(request.url).origin });
    return NextResponse.json({ ok: true, redirectUrl: started.redirectUrl });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The connection could not be started." }, { status: 502 });
  }
}
