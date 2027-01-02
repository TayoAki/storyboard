import { may } from "@app/core";
import { appsFromEnv, assistantLimitProblem, countCompanionUse, failCompanionTurn, getAccountSettings, listConnections, loadEngineSettings, startCompanionTurn, type Actor, type Db, type MailAccount } from "@app/db";
import type { Place } from "@/lib/outside/press";
import { browserAvailable } from "./browser";
import { companionPrompt } from "./prompt";
import { companionModel, companionReady } from "./ready";
import { companionTools } from "./tools";

/**
 * What one question needs, wherever it is asked: whether it may be asked (the
 * budget, the plan, the day's limit), and then the model, the words and the
 * tools. `place` is where the person is: on Slack, Telegram and Teams nobody sees the screens.
 */
export async function beginTurn(db: Db, who: { account: MailAccount; actor: Actor }, options: { said: string; place: "app" | Place }) {
  const { account, actor } = who;
  const no = (status: number, error: string) => ({ ok: false as const, status, error });
  if (!companionReady()) return no(503, "No AI is connected to this server yet (LLM_API_KEY).");
  const standard = companionModel();
  const settings = await loadEngineSettings(db, account.id, { classifyModel: standard, draftModel: standard });
  if (settings.overBudgetWhy) return no(429, `${settings.overBudgetWhy}.`);
  const full = await assistantLimitProblem(db, account.id);
  if (full) return no(429, full);
  const turn = await startCompanionTurn(db, account.id, actor.userId);
  if (!turn) return no(429, "You have reached today’s limit for the assistant. It is back tomorrow.");

  const { timezone } = await getAccountSettings(db, account.id);
  const browser = browserAvailable();
  const apps = appsFromEnv() ? [...new Set((await listConnections(db, account.id)).flatMap((entry) => (entry.app ? [entry.app.replace(/[^\w-]/g, "").slice(0, 60)] : [])))].slice(0, 60) : undefined;
  const today = new Date().toLocaleString("en-GB", { timeZone: timezone || "UTC", dateStyle: "full", timeStyle: "short" });
  return {
    ok: true as const,
    setup: {
      model: process.env.COMPANION_MODEL || settings.draftModel,
      prompt: companionPrompt({ email: account.email, name: actor.name === actor.email ? null : actor.name, today: `${today}, ${new Date().toISOString().slice(0, 10)}`, timezone: timezone || "UTC", browser, apps, place: options.place }),
      tools: companionTools(db, account, { browser, ...(apps ? { apps: { maySend: may(actor, "send"), mayConnect: may(actor, "mailbox"), by: actor.email } } : {}), said: options.said }),
      onUse: (use: { model: string; tokensIn: number; tokensOut: number }) => void countCompanionUse(db, turn, use).catch((error) => console.error("[companion] usage", error)),
    },
    fail: (error: unknown) => failCompanionTurn(db, turn, error instanceof Error ? error.message : "failed"),
  };
}
