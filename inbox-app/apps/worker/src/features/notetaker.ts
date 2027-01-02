import { linesFromTranscript, notetakerGreeting, notetakerName, planVisits, visitProgress, whyMissed } from "@app/core";
import {
  changeVisit, ensureMeeting, ensureNotetaker, getAccount, handOverVisit, NOTETAKER_JOBS, openVisit, recentVisits, visitFacts, type Db, type MailAccount, type NotetakerVisit,
} from "@app/db";
import { registerHandler } from "../hooks";
import { askForWords, callOff, fetchWords, forget, lookAtBot, moveBot, RecallError, sendBot } from "../notetaker/recall";
import type { Engine } from "../pipeline";

/**
 * The notetaker. Every few minutes, and every minute while it is out, the
 * worker compares the calendar with where it is booked, sends, moves or calls
 * it off, and asks how each visit goes. Asking, rather than being told, needs
 * no address at the other service and survives a restart.
 */
type Who = { id: string | null; name: string };
const say = (what: string, error: unknown) => console.error(`[notetaker] ${what}:`, error instanceof Error ? error.message : error);
/** No participant was free, or the service was away: tried again every minute for this long after the start. */
const LATE_MS = 15 * 60_000;
/** Writing the words down takes a part of the call's length. After this long it will not come any more. */
const WORDS_MS = 6 * 3_600_000;
const DUE_MS = 2 * 60_000;

const miss = (db: Db, visit: NotetakerVisit, why: string) => changeVisit(db, visit.id, { state: "missed", why });
async function callOffVisit(db: Db, visit: NotetakerVisit): Promise<void> {
  if (visit.botId) await callOff(visit.botId);
  await changeVisit(db, visit.id, { state: "cancelled" });
}

/** Ask for a participant. The visit is written down first, and its id makes asking again harmless. */
async function send(db: Db, visit: NotetakerVisit, who: Who, now: Date): Promise<void> {
  const soon = visit.startsAt.getTime() - now.getTime() <= 60_000;
  try {
    const botId = await sendBot({ visitId: visit.id, link: visit.link, name: notetakerName(who.name), greeting: notetakerGreeting(who.name), joinAt: soon ? null : visit.joinAt });
    await changeVisit(db, visit.id, { botId, state: "booked" });
  } catch (error) {
    say("sending", error);
    const again = error instanceof RecallError && error.again;
    if (!again || now.getTime() - Math.max(visit.startsAt.getTime(), visit.joinAt.getTime()) > LATE_MS) return miss(db, visit, again ? "No notetaker was free in time." : error instanceof RecallError && error.status === 400 ? "The link of the call was not accepted." : "The notetaker could not be sent.");
    await changeVisit(db, visit.id, { tried: true });
  }
}

/** The call is over: have the words written down, fetch them, hand them on. */
async function collect(db: Db, account: MailAccount, visit: NotetakerVisit, who: Who, now: Date): Promise<void> {
  const look = await lookAtBot(visit.botId!);
  const late = now.getTime() - visit.changedAt.getTime() > WORDS_MS;
  const recording = look?.recording;
  if (!recording) return late || !look ? miss(db, visit, "What was said could not be fetched.") : undefined;
  if (!recording.transcript) {
    if (recording.ready) await askForWords(recording.id);
    else if (late) await miss(db, visit, "What was said could not be fetched.");
    return;
  }
  if (recording.transcript.state === "failed" || (late && recording.transcript.state === "processing")) return miss(db, visit, "What was said could not be written down.");
  if (recording.transcript.state !== "done" || !recording.transcript.url) return;
  const lines = linesFromTranscript(await fetchWords(recording.transcript.url), { email: account.email, name: who.name });
  const spoken = Math.ceil(lines.reduce((most, line) => Math.max(most, line.atMs + line.longMs), 0) / 1_000);
  const startedAt = recording.startedAt ?? visit.joinAt;
  const seconds = Math.max(spoken, recording.completedAt ? Math.round((recording.completedAt.getTime() - startedAt.getTime()) / 1_000) : 0);
  if (!lines.length) { await changeVisit(db, visit.id, { state: "missed", why: "Nobody said anything.", seconds }); }
  else await handOverVisit(db, account.id, visit, { lines, startedAt, seconds, userId: who.id });
  await forget(visit.botId!).catch((error) => say("deleting the sound", error));
}

async function follow(db: Db, account: MailAccount, visit: NotetakerVisit, who: Who, now: Date): Promise<void> {
  if (visit.state === "booking") return send(db, visit, who, now);
  if (visit.state === "ended") return collect(db, account, visit, who, now);
  if (visit.state === "booked" && visit.joinAt.getTime() - now.getTime() > DUE_MS) return;
  const look = await lookAtBot(visit.botId!);
  if (!look) return miss(db, visit, whyMissed(""));
  const { state, heard, why } = visitProgress(look.events);
  // It was due, and the service never sent it.
  if (state === "booked" && now.getTime() - visit.joinAt.getTime() > 2 * LATE_MS) { await callOff(visit.botId!); return miss(db, visit, "The notetaker did not come."); }
  if (state !== "over") return state === visit.state ? undefined : changeVisit(db, visit.id, { state });
  if (!heard) return miss(db, visit, why);
  await changeVisit(db, visit.id, { state: "ended" });
  await collect(db, account, { ...visit, state: "ended", changedAt: now }, who, now);
}

export async function notetakerTick(engine: Engine, accountId: string, now = new Date()): Promise<void> {
  const { db } = engine;
  await ensureNotetaker(db, accountId, false, now); // the next look first, so that a failure below cannot end the chain
  await db.query("delete from jobs where type = $2 and status = 'done' and payload->>'accountId' = $1 and finished_at < now() - interval '1 day'", [accountId, NOTETAKER_JOBS.tick]);
  await db.tx(async (lock) => {
    const [mine] = await lock.query<{ ok: boolean }>("select pg_try_advisory_xact_lock(hashtext($1)) as ok", [`notetaker:${accountId}`]);
    if (!mine?.ok) return ensureNotetaker(db, accountId, true, now);
    const account = await getAccount(db, accountId);
    if (!account) return;
    const facts = await visitFacts(db, accountId, now);
    const steps = planVisits({ now, ...facts, off: facts.off || account.status !== "active" });
    for (const step of steps) {
      try {
        if (step.do === "cancel") await callOffVisit(db, facts.visits.find((one) => one.id === step.visit.id)!);
        else if (step.do === "move") {
          const visit = facts.visits.find((one) => one.id === step.visit.id)!;
          await moveBot(visit.botId!, step.call.link, step.call.start);
          await changeVisit(db, visit.id, { link: step.call.link, startsAt: step.call.start, joinAt: step.call.start });
        } else {
          const meeting = await db.tx((tx) => ensureMeeting(tx, accountId, step.call.ref));
          const visit = meeting?.id ? await openVisit(db, accountId, { meetingId: meeting.id, link: step.call.link, startsAt: step.call.start, joinAt: step.now && step.joinAt < now ? now : step.joinAt }) : null;
          if (visit) await send(db, visit, facts.by, now);
        }
      } catch (error) {
        say(step.do, error);
      }
    }
    const known = new Set(facts.visits.map((one) => one.id));
    const open = (await recentVisits(db, accountId)).filter((one) => !["done", "missed", "cancelled"].includes(one.state));
    for (const visit of open) {
      // Just sent: there is nothing to ask yet.
      if (known.has(visit.id)) await follow(db, account, visit, facts.by, now).catch((error) => say("following", error));
    }
    const left = (await recentVisits(db, accountId)).filter((one) => !["done", "missed", "cancelled"].includes(one.state));
    if (steps.some((step) => step.do === "cancel") || left.some((one) => one.state !== "booked" || one.joinAt.getTime() - now.getTime() < 5 * 60_000)) await ensureNotetaker(db, accountId, true, now);
  });
}

registerHandler(NOTETAKER_JOBS.tick, (engine, job) => notetakerTick(engine, String(job.payload.accountId)));
// The mailbox or the meeting is gone. The trigger in 560_notetaker.sql asks for this.
registerHandler(NOTETAKER_JOBS.leave, (_engine, job) => callOff(String(job.payload.botId)));
