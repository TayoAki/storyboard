import { getDb, newSlackEvent, slackApp } from "@app/db";
import { after, NextResponse } from "next/server";
import { verifySlackRequest } from "@/lib/slack/door";
import { hearSlack, type SlackEvent } from "@/lib/slack/talk";

export const dynamic = "force-dynamic";
/**
 * Where Slack says that somebody wrote to the bot. Open to the internet by
 * design: the signature is what lets a request in. Slack wants its answer
 * within three seconds and asks again otherwise, so the thinking comes after
 * the answer, and a repeated event is heard once.
 */
export async function POST(request: Request) {
  const read = await verifySlackRequest(request);
  if (!read.ok) return read.response;
  let body: { type?: string; challenge?: unknown; event_id?: unknown; team_id?: unknown; event?: SlackEvent };
  try {
    body = JSON.parse(read.rawBody);
  } catch {
    return NextResponse.json({ error: "Not understood" }, { status: 400 });
  }
  if (body?.type === "url_verification") return NextResponse.json({ challenge: String(body.challenge ?? "").slice(0, 500) });
  const { event_id: id, team_id: teamId, event } = body ?? {};
  if (body?.type !== "event_callback" || typeof id !== "string" || id.length > 100 || typeof teamId !== "string" || teamId.length > 40 || typeof event?.type !== "string") return NextResponse.json({ ok: true });
  const db = getDb();
  const app = slackApp()!;
  if (await newSlackEvent(db, id)) after(() => hearSlack(db, app.origin, teamId, event).catch((error) => console.error("[slack]", error)));
  return NextResponse.json({ ok: true });
}
