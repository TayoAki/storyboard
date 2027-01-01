/** Apart from runtime.ts, so that a screen can ask without loading the library. */
export const companionModel = (env: Record<string, string | undefined> = process.env) => env.COMPANION_MODEL || env.DRAFT_MODEL || env.CLASSIFY_MODEL || "openai/gpt-4o-mini";
export const companionReady = (env: Record<string, string | undefined> = process.env) => Boolean(env.LLM_API_KEY);
