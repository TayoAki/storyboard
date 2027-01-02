import { callbackOrigin, getDb, verifyTeamsSigned } from "@app/db";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { hearTeams } from "@/lib/teams/talk";

export const dynamic = "force-dynamic";
/**
 * The app's own worker says that something was written to the assistant in
 * Teams. Only the worker can sign that. Each id is good for one answer, which
 * goes to the chat and never back to the caller.
 */
export async function POST(request: Request) {
  const body = z.strictObject({ id: z.string().regex(/^tms_[0-9a-f]{48}$/) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Not understood" }, { status: 400 });
  if (!verifyTeamsSigned(body.data.id, request.headers.get("x-teams-signature"))) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const origin = callbackOrigin() ?? new URL(request.url).origin;
  after(() => hearTeams(getDb(), origin, body.data.id).catch((error) => console.error("[teams]", error)));
  return new NextResponse(null, { status: 202 });
}
