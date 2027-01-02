import { NOTETAKER, NOTETAKER_REGIONS, type BotEvent } from "@app/core";

/**
 * The only code that talks to Recall.ai, which runs the participant that joins
 * a call. It reaches one host, never follows a redirect there, and its errors
 * never hold the key. The transcript lies at an address of its own, which is
 * asked for without the key.
 */
export type RecallFetch = (url: string, init: RequestInit) => Promise<Response>;
let override: { fetch: RecallFetch; key: string } | null = null;
/** For tests. Pass null to go back to the real one. */
export function setRecall(next: RecallFetch | null): void {
  override = next ? { fetch: next, key: "test-key" } : null;
}

export class RecallError extends Error {
  constructor(readonly status: number, /** Worth another try. */ readonly again: boolean) {
    super(status ? `Recall.ai answered ${status}.` : "Recall.ai could not be reached.");
    this.name = "RecallError";
  }
}

const TIMEOUT_MS = 20_000;
const MAX_TRANSCRIPT = 40_000_000;
const ID = /^[0-9a-f-]{16,64}$/i;
export function recallBase(env: Record<string, string | undefined> = process.env): string {
  const region = env.RECALL_REGION?.trim() || NOTETAKER_REGIONS[0];
  if (!(NOTETAKER_REGIONS as readonly string[]).includes(region)) throw new Error(`RECALL_REGION must be one of ${NOTETAKER_REGIONS.join(", ")}.`);
  return `https://${region}.recall.ai/api/v1`;
}

async function call(method: string, path: string, body?: unknown, once?: string): Promise<any> {
  const key = override?.key ?? process.env.RECALL_API_KEY?.trim();
  if (!key) throw new Error("RECALL_API_KEY is not set.");
  let response: Response;
  try {
    response = await (override?.fetch ?? fetch)(`${recallBase()}${path}`, {
      method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { authorization: `Token ${key}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }), ...(once ? { "idempotency-key": once } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new RecallError(0, true);
  }
  // 507: no participant is free this moment. 409: the same request is still being worked on.
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new RecallError(response.status, [408, 409, 425, 429, 507].includes(response.status) || response.status >= 500); }
  return response.status === 204 ? null : response.json().catch(() => null);
}
const at = (id: string) => { if (!ID.test(id)) throw new Error("That is not an id of Recall.ai."); return encodeURIComponent(id); };

export type BotAsk = { visitId: string; link: string; name: string; greeting: string; /** Null: come now. */ joinAt: Date | null };
/** Asking twice with the same visit gives the same participant, not a second one. */
export async function sendBot(ask: BotAsk): Promise<string> {
  const chat = !/webex/i.test(new URL(ask.link).hostname); // Webex has no chat it can write to
  const made = await call("POST", "/bot/", {
    meeting_url: ask.link, bot_name: ask.name, ...(ask.joinAt ? { join_at: ask.joinAt.toISOString() } : {}), metadata: { visit: ask.visitId },
    // Kept there for a day at most, in case fetching the words fails. Deleted as soon as we have them.
    recording_config: { retention: { type: "timed", hours: 24 } },
    automatic_leave: { waiting_room_timeout: 600, noone_joined_timeout: 900, everyone_left_timeout: { timeout: 10 }, in_call_recording_timeout: NOTETAKER.hoursPerCall * 3_600 },
    ...(chat ? { chat: { on_bot_join: { send_to: "everyone", message: ask.greeting } } } : {}),
  }, ask.visitId);
  if (typeof made?.id !== "string") throw new RecallError(0, true);
  return made.id;
}
export const moveBot = (id: string, link: string, joinAt: Date) => call("PATCH", `/bot/${at(id)}/`, { meeting_url: link, join_at: joinAt.toISOString() });

export type BotRecording = { id: string; startedAt: Date | null; completedAt: Date | null; ready: boolean; transcript: { id: string; state: "processing" | "done" | "failed"; url: string | null } | null };
export type BotLook = { events: BotEvent[]; recording: BotRecording | null };
const date = (value: unknown) => { const time = typeof value === "string" ? Date.parse(value) : NaN; return Number.isNaN(time) ? null : new Date(time); };
const transcriptOf = (raw: any): BotRecording["transcript"] => {
  if (typeof raw?.id !== "string") return null;
  const code = raw.status?.code;
  return { id: raw.id, state: code === "done" ? "done" : code === "failed" || code === "deleted" ? "failed" : "processing", url: typeof raw.data?.download_url === "string" ? raw.data.download_url : null };
};
/** Null: there is no such participant any more. */
export async function lookAtBot(id: string): Promise<BotLook | null> {
  const bot = await call("GET", `/bot/${at(id)}/`).catch((error) => { if (error instanceof RecallError && error.status === 404) return null; throw error; });
  if (!bot) return null;
  const raw = Array.isArray(bot.recordings) ? bot.recordings.at(-1) : null;
  return {
    events: (Array.isArray(bot.status_changes) ? bot.status_changes : []).filter((one: any) => typeof one?.code === "string"),
    recording: typeof raw?.id === "string" ? { id: raw.id, startedAt: date(raw.started_at), completedAt: date(raw.completed_at), ready: raw.status?.code === "done", transcript: transcriptOf(raw.media_shortcuts?.transcript) } : null,
  };
}
export async function askForWords(recordingId: string): Promise<void> {
  await call("POST", `/recording/${at(recordingId)}/create_transcript/`, { provider: { recallai_async: { language_code: "auto" } }, diarization: { use_separate_streams_when_available: true } }, `words-${recordingId}`);
}
export async function fetchWords(address: string): Promise<unknown> {
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("The transcript is at an address that cannot be used.");
  let response: Response;
  try {
    response = await (override?.fetch ?? fetch)(url.href, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new RecallError(0, true);
  }
  if (!response.ok) throw new RecallError(response.status, true);
  const text = await response.text();
  if (text.length > MAX_TRANSCRIPT) throw new Error("The transcript is too long to read.");
  return JSON.parse(text);
}

const quiet = (work: Promise<unknown>) => work.then(() => true, (error) => { if (error instanceof RecallError && error.again) throw error; return false; });
/** Called off before it went, or sent out of the call. Whatever it heard is deleted. */
export async function callOff(id: string): Promise<void> {
  if (await quiet(call("DELETE", `/bot/${at(id)}/`))) return;
  await quiet(call("POST", `/bot/${at(id)}/leave_call/`));
  await forget(id);
}
/** The sound and the video go now, rather than after a day. */
export const forget = (id: string) => quiet(call("POST", `/bot/${at(id)}/delete_media/`));
