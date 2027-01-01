import { may } from "@app/core";
import { appsFromEnv, assistantLimitProblem, countCompanionUse, failCompanionTurn, getAccountSettings, getDb, listConnections, loadEngineSettings, startCompanionTurn } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireMember } from "@/lib/account";
import { browserAvailable } from "@/lib/companion/browser";
import { companionPrompt } from "@/lib/companion/prompt";
import { companionModel, companionReady } from "@/lib/companion/ready";
import { companionHandler } from "@/lib/companion/runtime";
import { companionTools } from "@/lib/companion/tools";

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
  const { account, user, actor } = await requireMember();
  if ((await params).slug.join("/") !== "agent/default/run") return no(404, "Not found.");
  const body = await request.text();
  if (body.length > MAX_BODY) return no(413, "This conversation has become too long. Start a new one.");
  if (!companionReady()) return no(503, "No AI is connected to this server yet (LLM_API_KEY).");
  const db = getDb();
  const standard = companionModel();
  const settings = await loadEngineSettings(db, account.id, { classifyModel: standard, draftModel: standard });
  if (settings.overBudgetWhy) return no(429, `${settings.overBudgetWhy}.`);
  const full = await assistantLimitProblem(db, account.id);
  if (full) return no(429, full);
  const turn = await startCompanionTurn(db, account.id, user.id);
  if (!turn) return no(429, "You have reached today’s limit for the assistant. It is back tomorrow.");

  const { timezone } = await getAccountSettings(db, account.id);
  const browser = browserAvailable();
  const apps = appsFromEnv() ? [...new Set((await listConnections(db, account.id)).flatMap((entry) => (entry.app ? [entry.app.replace(/[^\w-]/g, "").slice(0, 60)] : [])))].slice(0, 60) : undefined;
  const today = new Date().toLocaleString("en-GB", { timeZone: timezone || "UTC", dateStyle: "full", timeStyle: "short" });
  const handler = companionHandler({
    model: process.env.COMPANION_MODEL || settings.draftModel,
    prompt: companionPrompt({ email: account.email, name: user.name, today: `${today}, ${new Date().toISOString().slice(0, 10)}`, timezone: timezone || "UTC", browser, apps }),
    tools: companionTools(db, account, { browser, ...(apps ? { apps: { maySend: may(actor, "send"), mayConnect: may(actor, "mailbox"), by: user.email } } : {}), said: saidIn(body) }),
    onUse: (use) => void countCompanionUse(db, turn, use).catch((error) => console.error("[companion] usage", error)),
  });
  try {
    return await handler(new Request(request.url, { method: "POST", headers: request.headers, body, signal: request.signal }));
  } catch (error) {
    console.error("[companion]", error);
    await failCompanionTurn(db, turn, error instanceof Error ? error.message : "failed");
    return no(502, "The assistant could not answer. Try again in a moment.");
  }
}
