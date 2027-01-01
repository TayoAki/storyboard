import { getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireMember } from "@/lib/account";
import { companionModel } from "@/lib/companion/ready";
import { companionHandler } from "@/lib/companion/runtime";
import { beginTurn } from "@/lib/companion/turn";

/** The assistant beside the screens (CopilotKit). Two addresses are open, what it is and ask it; the library's others answer 404. */
export const dynamic = "force-dynamic";
const MAX_BODY = 600_000;
/** What the person themselves typed, out of the conversation the page sent along. */
function saidIn(body: string): string {
  try {
    const messages = (JSON.parse(body) as { messages?: { role?: string; content?: unknown }[] }).messages ?? [];
    return messages.flatMap((message) => (message.role === "user" && typeof message.content === "string" ? [message.content] : [])).join("\n");
  } catch {
    return "";
  }
}
const no = (status: number, error: string) => NextResponse.json({ error }, { status });
type Params = { params: Promise<{ slug: string[] }> };

export async function GET(request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  await requireMember();
  if ((await params).slug.join("/") !== "info") return no(404, "Not found.");
  return companionHandler({ prompt: "", model: companionModel(), tools: [], onUse: () => {} })(request);
}

export async function POST(request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, actor } = await requireMember();
  if ((await params).slug.join("/") !== "agent/default/run") return no(404, "Not found.");
  const body = await request.text();
  if (body.length > MAX_BODY) return no(413, "This conversation has become too long. Start a new one.");
  const turn = await beginTurn(getDb(), { account, actor }, { said: saidIn(body), place: "app" });
  if (!turn.ok) return no(turn.status, turn.error);
  const handler = companionHandler(turn.setup);
  try {
    return await handler(new Request(request.url, { method: "POST", headers: request.headers, body, signal: request.signal }));
  } catch (error) {
    console.error("[companion]", error);
    await turn.fail(error);
    return no(502, "The assistant could not answer. Try again in a moment.");
  }
}
