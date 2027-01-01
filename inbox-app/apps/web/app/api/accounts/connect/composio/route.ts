import { getDb } from "@app/db";
import { NextResponse, type NextRequest } from "next/server";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { appOriginFromEnv } from "@/lib/auth/policy";
import { connectorFromEnv } from "@/lib/connect/composio";
import { beginConnection } from "@/lib/connect/flow";

const SERVICES = { gmail: "composio", outlook: "composio_outlook" } as const;

/** Start connecting a Gmail or Outlook mailbox (`{service}`; Gmail when left out): returns the address of Composio's hosted sign-in page for this person. */
export async function POST(request: NextRequest) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const connector = connectorFromEnv();
  if (!connector) return NextResponse.json({ error: "Connecting a real mailbox is not set up here (COMPOSIO_API_KEY is missing)." }, { status: 503 });
  // As for Google sign-in: in production the return address comes from the server's settings, never from a request header.
  const appOrigin = appOriginFromEnv();
  if (!appOrigin && process.env.NODE_ENV === "production") return NextResponse.json({ error: "Connecting a real mailbox is not set up here (APP_URL is missing)." }, { status: 503 });
  const body: unknown = await request.json().catch(() => null);
  const service = (body && typeof body === "object" && "service" in body ? body.service : "gmail") as keyof typeof SERVICES;
  if (typeof service !== "string" || !Object.hasOwn(SERVICES, service)) return NextResponse.json({ error: "Choose Gmail or Outlook." }, { status: 400 });
  try {
    const started = await beginConnection(getDb(), connector, { provider: SERVICES[service], userId: session.user.id, appOrigin: appOrigin ?? new URL(request.url).origin });
    return NextResponse.json({ ok: true, redirectUrl: started.redirectUrl });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The connection could not be started." }, { status: 502 });
  }
}
