import { aiConfigFromEnv, translateEmail } from "@app/ai";
import { finishTranslation, getAccount, getTranslation, loadEngineSettings, PLAN_EMAILS_USED_UP, TRANSLATE_JOB, TRANSLATE_MAX_CHARS } from "@app/db";
import { registerHandler } from "../hooks";

/** Translating one email, because a person pressed the button. Reads the email and writes a text for the screen, nothing else. */
export type Translator = (input: { subject: string; text: string; language: string }, model: string) => ReturnType<typeof translateEmail>;
let override: Translator | null = null;
/** Tests use a stand-in for the model. Pass null to go back to the configured one. */
export function setTranslator(next: Translator | null): void {
  override = next;
}
const configured: Translator = (input, model) => {
  const config = aiConfigFromEnv();
  return translateEmail({ ...config, model: model || config.draftModel }, input);
};

registerHandler(TRANSLATE_JOB, async (engine, job) => {
  const { db } = engine;
  const accountId = String(job.payload.accountId);
  const row = await getTranslation(db, accountId, String(job.payload.translationId));
  if (!row || row.status !== "working") return;
  const fail = (error: string) => finishTranslation(db, row.id, { error });
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return fail("The mailbox is not connected.");
  const settings = await loadEngineSettings(db, accountId, engine.deploymentModels ?? { classifyModel: "", draftModel: "" });
  if (settings.overBudgetWhy === PLAN_EMAILS_USED_UP) return fail(`${PLAN_EMAILS_USED_UP}.`);
  if (settings.overBudget) return fail("Today’s AI budget is used up. Try again tomorrow, or raise it in Settings.");
  let message;
  try {
    message = await engine.providerFor(account).getMessage(row.messageId);
  } catch (error) {
    console.error("[translate]", error instanceof Error ? error.message : error);
    return fail("The email could not be read.");
  }
  const text = message.bodyText.trim();
  if (!text) return fail("This email has no text to translate.");
  try {
    const { usage, ...done } = await (override ?? configured)({ subject: message.subject.slice(0, 500), text: text.slice(0, TRANSLATE_MAX_CHARS), language: row.language }, settings.draftModel);
    await finishTranslation(db, row.id, { ...done, cut: text.length > TRANSLATE_MAX_CHARS, usage });
  } catch (error) {
    console.error("[translate]", error instanceof Error ? error.message : error);
    await fail("The AI service could not translate this email. Try again in a moment.");
  }
});
