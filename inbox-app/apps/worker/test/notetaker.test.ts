import { chooseRecording, createOwnMeeting, callsWithVisits, getRecording, recordingLines, runUntilEmpty, saveRecordSettings, wakeNotetaker, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { configureRecordingNotes } from "../src/features/recordings";
import { notetakerTick } from "../src/features/notetaker";
import { setRecall } from "../src/notetaker/recall";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

/** A stand-in for Recall.ai that keeps its rules: what can be moved, what can only leave, and one participant for one key. */
type Bot = { id: string; body: any; status_changes: any[]; recordings: any[]; left: boolean; wiped: boolean };
let bots: Bot[] = [];
let full = 0;
let asked: { method: string; path: string; key: string | null }[] = [];
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const WORDS = [
  { participant: { name: "Nora Vale", email: null, is_host: true }, words: said("Let us take oak for the long wall.", 2) },
  { participant: { name: "Me Myself", email: null }, words: said("Good. I will send you the drawings.", 9) },
];
function said(text: string, from: number) { return text.split(" ").map((word, at) => ({ text: word, start_timestamp: { relative: from + at * 0.3 }, end_timestamp: { relative: from + at * 0.3 + 0.2 } })); }
const recall = async (url: string, init: RequestInit): Promise<Response> => {
  const { hostname, pathname } = new URL(url);
  const method = init.method ?? "GET";
  const headers = init.headers as Record<string, string> | undefined;
  asked.push({ method, path: pathname, key: headers?.authorization ?? null });
  if (hostname === "files.example") return json(WORDS);
  expect(hostname).toBe("us-west-2.recall.ai");
  const body = init.body ? JSON.parse(String(init.body)) : null;
  if (pathname === "/api/v1/bot/") {
    if (full-- > 0) return json({}, 507);
    const old = bots.find((bot) => bot.body.metadata.visit === headers!["idempotency-key"]);
    const id = `00000000-0000-4000-8000-${String(bots.length + 1).padStart(12, "0")}`;
    if (!old) bots.push({ id, body, status_changes: [], recordings: [], left: false, wiped: false });
    return json({ id: old?.id ?? id }, 201);
  }
  const [, , , kind, id, what] = pathname.split("/");
  if (kind === "recording") { for (const bot of bots) for (const one of bot.recordings) if (one.id === id) one.media_shortcuts.transcript = { id: "t", status: { code: "done" }, data: { download_url: "https://files.example/words.json" } }; return json({}, 201); }
  const bot = bots.find((one) => one.id === id);
  if (!bot) return json({}, 404);
  const out = bot.status_changes.length > 0;
  if (what === "leave_call") bot.left = true;
  else if (what === "delete_media") bot.wiped = true;
  else if (method === "DELETE") { if (out) return json({}, 405); bots = bots.filter((one) => one !== bot); return new Response(null, { status: 204 }); }
  else if (method === "PATCH") { if (out) return json({}, 400); Object.assign(bot.body, body); }
  return json({ id, status_changes: bot.status_changes, recordings: bot.recordings });
};

let db: Db;
const keep = process.env.RECALL_API_KEY;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => { setRecall(null); if (keep === undefined) delete process.env.RECALL_API_KEY; else process.env.RECALL_API_KEY = keep; await db.close(); });
beforeEach(async () => {
  await reset(db);
  await db.query("update users set name = 'Me Myself' where id = 'user_test'");
  configureRecordingNotes(null);
  process.env.RECALL_API_KEY = "k";
  [bots, full, asked] = [[], 0, []];
  setRecall(recall);
});

const LINK = "https://meet.google.com/abc-defg-hij";
const engine = () => engineFor(db, fakePlanner());
const tick = (now?: Date) => notetakerTick(engine(), ACCOUNT, now);
const on = (bot = true) => saveRecordSettings(db, ACCOUNT, { calls: "all", bot, notes: true, email: false, draft: true }, "user_test");
const visits = () => db.query("select state, why, bot_id, link, starts_at, seconds, recording_id from notetaker_visits order by created_at");
/** A meeting of half an hour that starts in so many minutes. */
async function meeting(inMinutes: number, location = LINK): Promise<{ id: string; start: Date }> {
  const start = new Date(Math.floor(Date.now() / 60_000) * 60_000 + inMinutes * 60_000);
  const made = await createOwnMeeting(db, ACCOUNT, { title: "Shelves", day: start.toISOString().slice(0, 10), startTime: "10:00", endTime: "10:30", location, people: ["nora@fernhill.example"] });
  if (!made.ok) throw new Error(made.error);
  await db.query("update meetings set starts_at = $2, ends_at = $3 where id = $1", [made.id, start, new Date(start.getTime() + 30 * 60_000)]);
  return { id: made.id, start };
}
const reports = (...codes: [string, string?][]) => { bots[0]!.status_changes = codes.map(([code, sub_code], at) => ({ code, sub_code: sub_code ?? null, created_at: new Date(1e12 + at * 1_000).toISOString() })); };

describe("the notetaker", () => {
  it("goes to a call by itself, and its words become notes like those of any recording", async () => {
    await on();
    const { id, start } = await meeting(120);
    await meeting(90, "Room 4");
    await tick();
    expect(bots).toHaveLength(1);
    expect(bots[0]!.body).toMatchObject({ meeting_url: LINK, bot_name: "Me’s notetaker", join_at: start.toISOString(), recording_config: { retention: { type: "timed", hours: 24 } } });
    expect(bots[0]!.body.chat.on_bot_join.message).toContain("Me Myself");
    expect((await callsWithVisits(db, ACCOUNT)).calls.map((one) => [one.joins, one.visit?.state ?? null])).toEqual([[false, null], [true, "booked"]]);
    await tick();
    expect(bots).toHaveLength(1);

    const during = new Date(start.getTime() + 60_000);
    for (const [code, state] of [["joining_call", "joining"], ["in_waiting_room", "waiting"], ["in_call_recording", "in_call"]] as const) {
      reports([code]);
      await tick(during);
      expect((await visits())[0]).toMatchObject({ state });
    }
    // It runs over: nobody sends it away.
    await tick(new Date(start.getTime() + 50 * 60_000));
    expect(bots[0]!.left).toBe(false);

    reports(["in_call_recording"], ["call_ended", "timeout_exceeded_everyone_left"], ["done"]);
    bots[0]!.recordings = [{ id: "00000000-0000-4000-8000-00000000aaaa", started_at: start.toISOString(), completed_at: new Date(start.getTime() + 600_000).toISOString(), status: { code: "done" }, media_shortcuts: { transcript: null } }];
    await tick(new Date(start.getTime() + 52 * 60_000));
    expect((await visits())[0]).toMatchObject({ state: "ended" });
    await tick(new Date(start.getTime() + 53 * 60_000));
    const [visit] = await visits();
    expect(visit).toMatchObject({ state: "done", link: "", seconds: 600 });
    expect(bots[0]!.wiped).toBe(true);
    // The key goes to the service and not to where the words lie.
    expect(asked.find((one) => one.path === "/words.json")!.key).toBeNull();
    expect(asked.find((one) => one.path === "/api/v1/bot/")!.key).toBe("Token test-key");

    expect((await recordingLines(db, ACCOUNT, visit!.recording_id)).map((line) => [line.track, line.speaker, line.text])).toEqual([["them", "Nora Vale", "Let us take oak for the long wall."], ["me", "", "Good. I will send you the drawings."]]);
    expect(await getRecording(db, ACCOUNT, visit!.recording_id)).toMatchObject({ meetingId: id, source: "bot", startedBy: "user_test", seconds: 600, status: "queued" });
    await runUntilEmpty(db, handlersFor(engine()));
    expect((await getRecording(db, ACCOUNT, visit!.recording_id))!.status).toBe("done");
  });

  it("follows the calendar: moved, switched off for one call, switched off for all", async () => {
    await on();
    const { id, start } = await meeting(120);
    await tick();
    const later = new Date(start.getTime() + 3_600_000);
    await db.query("update meetings set starts_at = $2, ends_at = $3 where id = $1", [id, later, new Date(later.getTime() + 600_000)]);
    await tick();
    expect(bots).toHaveLength(1);
    expect(bots[0]!.body.join_at).toBe(later.toISOString());
    await chooseRecording(db, ACCOUNT, id, false);
    await tick();
    expect(bots).toHaveLength(0);
    await chooseRecording(db, ACCOUNT, id, true);
    await tick();
    expect(bots).toHaveLength(1);
    await on(false);
    await tick();
    expect(bots).toHaveLength(0);
    expect((await visits()).map((one) => one.state)).toEqual(["cancelled", "cancelled"]);
  });

  it("leaves a call that is going on when a person says so, and deletes what it heard", async () => {
    await on();
    const { id, start } = await meeting(5);
    await tick();
    reports(["in_call_recording"]);
    await tick(start);
    await chooseRecording(db, ACCOUNT, id, false);
    await tick(start);
    expect(bots[0]).toMatchObject({ left: true, wiped: true });
    expect((await visits())[0]).toMatchObject({ state: "cancelled", recording_id: null });
  });

  it("says why it was not there, and does not come back to the same call", async () => {
    await on();
    const { start } = await meeting(5);
    await tick();
    reports(["joining_call"], ["in_waiting_room"], ["call_ended", "timeout_exceeded_waiting_room"], ["done"]);
    const after = new Date(start.getTime() + 11 * 60_000);
    await tick(after);
    await tick(after);
    expect(bots).toHaveLength(1);
    expect(await visits()).toMatchObject([{ state: "missed", why: "Nobody let the notetaker in.", recording_id: null }]);
  });

  it("asks again when nobody is free, without sending two", async () => {
    await on();
    const { start } = await meeting(3);
    full = 2;
    await tick(); await tick();
    expect((await visits())[0]).toMatchObject({ state: "booking", bot_id: null });
    await tick(); await tick();
    expect(bots).toHaveLength(1);
    await on(false); await tick(); await on();
    full = 99;
    await tick();
    await tick(new Date(start.getTime() + 16 * 60_000));
    expect((await visits()).at(-1)).toMatchObject({ state: "missed", why: "No notetaker was free in time." });
  });

  it("goes nowhere without a key, without the plan’s hours, or from a mailbox that is paused", async () => {
    await on();
    await meeting(60);
    process.env.NOTETAKER_HOURS = "0";
    await tick();
    delete process.env.NOTETAKER_HOURS;
    delete process.env.RECALL_API_KEY;
    await tick();
    process.env.RECALL_API_KEY = "k";
    await db.query("update mail_accounts set status = 'paused' where id = $1", [ACCOUNT]);
    await tick();
    expect(bots).toHaveLength(0);
  });

  it("is called off when the mailbox is deleted", async () => {
    await on();
    await meeting(60);
    await tick();
    expect(bots).toHaveLength(1);
    await db.query("delete from users where email = $1", [OWNER]);
    await runUntilEmpty(db, handlersFor(engine()));
    expect(bots).toHaveLength(0);
  });

  it("keeps looking by itself once it is switched on, with one job for each moment", async () => {
    await on();
    await wakeNotetaker(db, ACCOUNT);
    await runUntilEmpty(db, handlersFor(engine()));
    await tick();
    expect(await db.query("select 1 from jobs where type = 'notetaker-tick' and status = 'queued'")).toHaveLength(1);
  });
});
