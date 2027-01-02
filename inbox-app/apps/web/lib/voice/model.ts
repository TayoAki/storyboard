import { companionReady } from "@/lib/companion/ready";

/**
 * The second place where the web app talks to a model (the first is
 * lib/companion/runtime.ts): a person is waiting with the microphone button
 * under their finger, and the worker's queue would take too long. Nothing here
 * keeps the sound or the words.
 */
type Env = Record<string, string | undefined>;
export const HEAR_LIMITS = { bytes: 5_000_000, seconds: 125 } as const;
/** What a browser records in, and what the service calls it. */
export const SOUND_TYPES: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav", "audio/mpeg": "mp3" };

export const voiceReady = (env: Env = process.env) => companionReady(env);
export const hearingModel = (env: Env = process.env) => env.VOICE_MODEL || "openai/gpt-4o-mini-transcribe";
export const writingModel = (env: Env = process.env) => env.DRAFT_MODEL || "openai/gpt-4o-mini";

/** Says the assistant's answers in a spoken conversation. Chosen for how soon it starts: the whole sentence is there in under half a second. */
export const speakingModel = (env: Env = process.env) => env.SPEECH_MODEL || "inworld/inworld-tts-2-flash";
export const SAY_LIMIT = 700;

export class ModelError extends Error {}
export type Used = { model: string; tokensIn: number; tokensOut: number };

async function request(path: string, body: object, signal: AbortSignal, env: Env): Promise<Response> {
  const base = (env.LLM_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");
  const answer = await fetch(`${base}${path}`, {
    method: "POST", headers: { authorization: `Bearer ${env.LLM_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
  });
  if (!answer.ok) throw new ModelError(`The AI service answered ${answer.status}`);
  return answer;
}
const ask = async (...input: Parameters<typeof request>): Promise<any> => (await request(...input)).json();
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export async function hear(input: { sound: Uint8Array; format: string; hint: string; language?: string; signal: AbortSignal }, env: Env = process.env): Promise<{ text: string; used: Used }> {
  const model = hearingModel(env);
  const answer = await ask("/audio/transcriptions", {
    model, input_audio: { data: Buffer.from(input.sound).toString("base64"), format: input.format }, ...(input.hint ? { prompt: input.hint } : {}), ...(input.language ? { language: input.language } : {}),
  }, input.signal, env);
  return { text: typeof answer.text === "string" ? answer.text.trim() : "", used: { model, tokensIn: count(answer.usage?.input_tokens), tokensOut: count(answer.usage?.output_tokens) } };
}

export async function write(input: { model: string; system: string; text: string; maxTokens: number; signal: AbortSignal }, env: Env = process.env): Promise<{ text: string; used: Used }> {
  const answer = await ask("/chat/completions", { model: input.model, temperature: 0.2, max_tokens: input.maxTokens, messages: [{ role: "system", content: input.system }, { role: "user", content: input.text }] }, input.signal, env);
  const text = answer.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new ModelError("The AI service gave no text");
  return { text: text.trim(), used: { model: input.model, tokensIn: count(answer.usage?.prompt_tokens), tokensOut: count(answer.usage?.completion_tokens) } };
}

/** The sound of a sentence or two. Counted by the letter, which is how these services charge. */
export async function speak(input: { text: string; signal: AbortSignal }, env: Env = process.env): Promise<{ sound: ArrayBuffer; used: Used }> {
  const model = speakingModel(env);
  const answer = await request("/audio/speech", { model, input: input.text, voice: env.SPEECH_VOICE || "Abby", response_format: "mp3" }, input.signal, env);
  const sound = await answer.arrayBuffer();
  if (sound.byteLength < 200 || (answer.headers.get("content-type") ?? "").includes("json")) throw new ModelError("The AI service gave no sound");
  return { sound, used: { model, tokensIn: input.text.length, tokensOut: 0 } };
}
