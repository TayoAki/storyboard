import { slackApp, verifySlackSignature } from "@app/db";
import { NextResponse } from "next/server";

const MAX_BYTES = 500_000;
/** The body of a request that Slack signed, or the refusal. */
export async function verifySlackRequest(request: Request): Promise<{ ok: true; rawBody: string } | { ok: false; response: NextResponse }> {
  const no = (status: number, error: string) => ({ ok: false as const, response: NextResponse.json({ error }, { status }) });
  const app = slackApp();
  if (!app) return no(404, "Not found");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return no(413, "Too large");
  const rawBody = await request.text();
  if (rawBody.length > MAX_BYTES) return no(413, "Too large");
  if (!verifySlackSignature({ rawBody, timestamp: request.headers.get("x-slack-request-timestamp"), signature: request.headers.get("x-slack-signature"), secret: app.signingSecret })) return no(401, "Not allowed");
  return { ok: true, rawBody };
}
