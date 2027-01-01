import { countCompanionUse, failCompanionTurn, loadEngineSettings, startCompanionTurn, type CompanionUse, type Db } from "@app/db";
import { refuse } from "@/components/compose/server";
import { ModelError, voiceReady, writingModel, type Used } from "./model";

type Who = { account: { id: string }; user: { id: string } };

/** One use of the AI for somebody who is talking: within the budget and the day's limit, counted, and with a plain answer when it fails. */
export async function useModel(db: Db, { account, user }: Who, kind: Exclude<CompanionUse, "chat">, seconds: number, run: (draftModel: string) => Promise<{ used: Used; answer: Response }>): Promise<Response> {
  if (!voiceReady()) return refuse(503, "No AI is connected to this server yet.", { code: "no_ai" });
  const settings = await loadEngineSettings(db, account.id, { classifyModel: writingModel(), draftModel: writingModel() });
  if (settings.overBudgetWhy) return refuse(429, `${settings.overBudgetWhy}.`, { code: "budget" });
  const turn = await startCompanionTurn(db, account.id, user.id, kind, seconds);
  if (!turn) return refuse(429, "You have reached today’s limit for talking. It is back tomorrow.", { code: "limit" });
  try {
    const { used, answer } = await run(settings.draftModel);
    await countCompanionUse(db, turn, used);
    return answer;
  } catch (error) {
    // Never the sound or the words: only what went wrong.
    const why = error instanceof ModelError ? error.message : error instanceof Error ? error.name : "failed";
    console.error(`[voice] ${kind}: ${why}`);
    await failCompanionTurn(db, turn, why);
    return refuse(502, "The AI could not be reached just now. Try again in a moment.", { code: "failed" });
  }
}
