import { getDb, slackApp } from "@app/db";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { verifySlackRequest } from "@/lib/slack/door";
import { pressInSlack } from "@/lib/slack/talk";

export const dynamic = "force-dynamic";
const press = z.object({
  type: z.literal("block_actions"), team: z.object({ id: z.string().max(40) }), user: z.object({ id: z.string().max(40), team_id: z.string().max(40).optional() }), response_url: z.string().max(500),
  actions: z.array(z.object({ action_id: z.string().max(100), value: z.string().max(100).optional() })).min(1),
});

/** A press on a button under an answer in Slack. Let in by Slack's signature, like the events beside it. */
export async function POST(request: Request) {
  const read = await verifySlackRequest(request);
  if (!read.ok) return read.response;
  let sent: unknown = null;
  try {
    sent = JSON.parse(new URLSearchParams(read.rawBody).get("payload") ?? "");
  } catch { /* answered below */ }
  const body = press.safeParse(sent);
  // Anything else, such as a button that only opens the app, needs no answer.
  const action = body.success ? body.data.actions[0]! : null;
  if (!body.success || !action?.value || !["yes", "no"].includes(action.action_id) || (body.data.user.team_id && body.data.user.team_id !== body.data.team.id)) return new NextResponse(null, { status: 200 });
  const { team, user, response_url: responseUrl } = body.data;
  const cardId = action.value;
  after(() => pressInSlack(getDb(), slackApp()!.origin, { teamId: team.id, slackUserId: user.id, cardId, yes: action.action_id === "yes", responseUrl }).catch((error) => console.error("[slack]", error)));
  return new NextResponse(null, { status: 200 });
}
