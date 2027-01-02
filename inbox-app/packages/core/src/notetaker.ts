import type { Line, Track } from "./recording";

/** The notetaker: when it goes to which call, what its progress means, and how its transcript becomes ours. Pure. */

export const NOTETAKER = {
  /** Hours of calls for one mailbox in a calendar month. Each costs the operator money. NOTETAKER_HOURS changes it. */
  hoursPerMonth: 40,
  /** It leaves after this long, whatever is still going on. */
  hoursPerCall: 4,
  /** The service can only promise to be on time, and only lets a visit be moved, when it is further away than this. */
  noticeMinutes: 10,
} as const;
export const NOTETAKER_REGIONS = ["us-west-2", "us-east-1", "eu-central-1", "ap-northeast-1"] as const;
type Env = Record<string, string | undefined>;
export const notetakerReady = (env: Env): boolean => !!env.RECALL_API_KEY?.trim();
export const notetakerHours = (env: Env): number => { const hours = Number(env.NOTETAKER_HOURS); return env.NOTETAKER_HOURS?.trim() && Number.isFinite(hours) && hours >= 0 ? hours : NOTETAKER.hoursPerMonth; };

export type VisitState = "booking" | "booked" | "joining" | "waiting" | "in_call" | "ended" | "done" | "missed" | "cancelled";
const AHEAD: readonly VisitState[] = ["booking", "booked"];
/** It is on its way in, or inside. */
const LIVE: readonly VisitState[] = ["joining", "waiting", "in_call"];
export const OPEN_VISITS: readonly VisitState[] = [...AHEAD, ...LIVE, "ended"];

/** Not every video service lets a notetaker in. `name` is what `callLink` calls it. */
export const notetakerCanJoin = (link: { name: string } | null): boolean => link !== null && ["Google Meet", "Zoom", "Teams", "Webex"].includes(link.name);
/** "Dana’s notetaker": everybody in the call sees whose it is. */
export const notetakerName = (name: string): string => {
  const first = name.replace(/[^\p{L}\p{M}\p{N}' .-]/gu, "").trim().split(/\s+/)[0] ?? "";
  return first ? `${first.slice(0, 60)}’s notetaker` : "Notetaker";
};
/** Written into the chat of the call when it arrives. */
export const notetakerGreeting = (name: string): string => `Hello. I write down what is said, for ${name.trim() || "one of the people here"}’s notes. The sound is deleted afterwards. If you do not want this, say so, and I can be removed from the call.`;

export type WantedCall = { ref: string; meetingId: string | null; link: string; start: Date; end: Date };
export type Visit = { id: string; meetingId: string; state: VisitState; link: string; startsAt: Date; joinAt: Date };
export type VisitStep = { do: "book"; call: WantedCall; joinAt: Date; /** Too close to promise a time: it comes as soon as it can. */ now: boolean } | { do: "move"; visit: Visit; call: WantedCall } | { do: "cancel"; visit: Visit };

const notice = NOTETAKER.noticeMinutes * 60_000;
const same = (visit: Visit, call: WantedCall) => visit.link === call.link && Math.abs(visit.startsAt.getTime() - call.start.getTime()) < 60_000;
/**
 * What to do so that the notetaker goes to the calls it should, once to each.
 * `refused`: meetings a person switched off. `off`: it may not go anywhere.
 * `visits` holds the open visits and those already over, newest first.
 */
export function planVisits(input: { now: Date; wanted: readonly WantedCall[]; visits: readonly Visit[]; refused: ReadonlySet<string>; off: boolean; /** No hours left this month. */ full: boolean }): VisitStep[] {
  const { now } = input;
  const steps: VisitStep[] = [];
  const wanted = input.off ? [] : input.wanted.filter((call) => call.end.getTime() > now.getTime() + 60_000);
  for (const visit of input.visits) {
    const call = wanted.find((one) => one.meetingId === visit.meetingId);
    // Once it was due, a call that runs over, or is moved while it goes on, is left alone. Only a person ends it.
    if (LIVE.includes(visit.state) || (visit.state === "booked" && visit.joinAt <= now)) {
      if (input.off || input.refused.has(visit.meetingId)) steps.push({ do: "cancel", visit });
    } else if (AHEAD.includes(visit.state)) {
      if (!call) steps.push({ do: "cancel", visit });
      else if (!same(visit, call) && visit.state === "booked") steps.push(visit.joinAt.getTime() - now.getTime() > notice && call.start.getTime() - now.getTime() > notice ? { do: "move", visit, call } : { do: "cancel", visit });
    }
  }
  if (input.full) return steps;
  for (const call of wanted) {
    const visits = input.visits.filter((visit) => visit.meetingId === call.meetingId);
    if (visits.some((visit) => OPEN_VISITS.includes(visit.state))) continue;
    // It has been there, or was turned away. It does not come back to the same call by itself.
    if (visits.some((visit) => (visit.state === "done" || visit.state === "missed") && same({ ...visit, link: call.link }, call))) continue;
    steps.push({ do: "book", call, joinAt: call.start, now: call.start.getTime() - now.getTime() <= notice });
  }
  return steps;
}

/** What the service reports, in order. */
export type BotEvent = { code: string; sub_code?: string | null; created_at?: string | null };
const NOT_LET_IN = "Nobody let the notetaker in.";
const REASONS: [RegExp, string][] = [
  [/waiting_room|denied|knocking|not_invited|host_not_present/, NOT_LET_IN],
  [/kicked/, "Somebody removed the notetaker from the call."],
  [/noone_joined|not_started|meeting_ended|call_ended/, "Nobody came to the call."],
  [/password|pin_required|passcode/, "The call asks for a password that is not in the link."],
  [/expired|invalid|not_found/, "The link of the call does not work any more."],
  [/full/, "The call was full."],
  [/sign_in|login|registration|email_required|anonymous|organisation|authorized|2fa|sso/, "The call only lets in people who are signed in."],
  [/blocked|disabled|not_supported|recording/, "The host does not allow notetakers."],
];
export const whyMissed = (code: string): string => REASONS.find(([pattern]) => pattern.test(code))?.[1] ?? "The notetaker could not join the call.";

export type Progress = { state: "booked" | "joining" | "waiting" | "in_call" | "over"; /** It heard something. */ heard: boolean; /** Why it came to nothing, if it did. */ why: string };
export function visitProgress(events: readonly BotEvent[]): Progress {
  const heard = events.some((event) => event.code === "in_call_recording");
  const last = [...events].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "")).at(-1);
  const reason = [...events].reverse().find((event) => event.sub_code && ["fatal", "call_ended", "recording_permission_denied"].includes(event.code));
  const why = whyMissed(reason?.sub_code ?? last?.code ?? "");
  const state = !last || last.code === "ready" ? "booked" : last.code === "joining_call" ? "joining" : last.code === "in_waiting_room" ? "waiting" : ["done", "fatal"].includes(last.code) ? "over" : "in_call";
  return { state, heard, why };
}

// ---- the transcript ----

/** A file from outside: nothing in it is taken for granted. */
type Said = { participant?: { name?: unknown; email?: unknown } | null; words?: unknown };
const LINE_CHARS = 400;
const PAUSE_MS = 2_000;
const plainName = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 80) : "");

/** Cut into lines where somebody stops for a moment, or has said a few sentences. Who “me” is, is known by the email or the full name. */
export function linesFromTranscript(raw: unknown, me: { email: string; name: string }): Line[] {
  const lines: Line[] = [];
  const own = me.name.trim().toLowerCase();
  for (const said of (Array.isArray(raw) ? raw : []) as (Said | null)[]) {
    const words = (Array.isArray(said?.words) ? said.words : []).flatMap((one: any) => {
      const text = typeof one?.text === "string" ? one.text.trim() : "";
      const from = Number(one?.start_timestamp?.relative);
      const to = Number(one?.end_timestamp?.relative ?? from);
      return text && Number.isFinite(from) && from >= 0 ? [{ text, from: Math.round(from * 1_000), to: Math.round(Math.max(from, Number.isFinite(to) ? to : from) * 1_000) }] : [];
    });
    const name = plainName(said?.participant?.name);
    const mine = (own !== "" && name.toLowerCase() === own) || (typeof said?.participant?.email === "string" && said.participant.email.trim().toLowerCase() === me.email.toLowerCase());
    let open: { from: number; to: number; text: string } | null = null;
    const close = () => { if (open) lines.push({ track: mine ? "me" : "them", atMs: open.from, longMs: open.to - open.from, text: open.text, speaker: mine ? "" : name }); open = null; };
    for (const word of words) {
      const now = open as { from: number; to: number; text: string } | null;
      if (now && (word.from - now.to > PAUSE_MS || now.text.length + word.text.length > LINE_CHARS * 2 || (now.text.length > LINE_CHARS && /[.!?…]$/.test(now.text)))) close();
      const into = open as { from: number; to: number; text: string } | null;
      if (into) { into.text += ` ${word.text}`; into.to = Math.max(into.to, word.to); } else open = { from: word.from, to: word.to, text: word.text };
    }
    close();
  }
  lines.sort((a, b) => a.atMs - b.atMs);
  // Two people can begin in the same instant. A line is known by its side and moment, so the later one gives way by a thousandth.
  const taken = new Set<string>();
  const key = (track: Track, at: number) => `${track} ${at}`;
  for (const line of lines) { while (taken.has(key(line.track, line.atMs))) line.atMs++; taken.add(key(line.track, line.atMs)); }
  return lines;
}
