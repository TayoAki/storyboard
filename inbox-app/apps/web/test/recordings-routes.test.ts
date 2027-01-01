import { createServer, type Server } from "node:http";
import { addRecordingSample, NOTES_JOB, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PUT as offer } from "@/app/api/meetings/[id]/record/route";
import { GET as coming } from "@/app/api/meetings/coming/route";
import { PUT as saveSettings } from "@/app/api/meetings/record-settings/route";
import { POST as finish } from "@/app/api/meetings/recordings/[id]/finish/route";
import { POST as again } from "@/app/api/meetings/recordings/[id]/notes/route";
import { POST as piece } from "@/app/api/meetings/recordings/[id]/pieces/route";
import { DELETE as away, GET as state } from "@/app/api/meetings/recordings/[id]/route";
import { PUT as speaker } from "@/app/api/meetings/recordings/[id]/speaker/route";
import { POST as start } from "@/app/api/meetings/recordings/route";
import { ACCOUNT, call, reset, setupDb, USER } from "./helpers";

let db: Db;
let gateway: Server;
let asked: any[] = [];
let says = "";
beforeAll(async () => {
  db = await setupDb();
  gateway = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk)).on("end", () => {
      asked.push(JSON.parse(body));
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ text: says, usage: { input_tokens: 30, output_tokens: 12 } }));
    });
  });
  await new Promise<void>((done) => gateway.listen(0, "127.0.0.1", done));
  process.env.LLM_BASE_URL = `http://127.0.0.1:${(gateway.address() as { port: number }).port}/v1`;
});
beforeEach(async () => {
  await reset(db);
  process.env.LLM_API_KEY = "test";
  [asked, says] = [[], ""];
});
afterAll(async () => {
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_BASE_URL;
  gateway.close();
  await db.close();
});

const begin = async (body: object = {}) => (await call(start, { body: { title: "Call with the joiner", source: "call", told: true, ...body }, url: "/api/meetings/recordings" }));
const at = (id: string) => `/api/meetings/recordings/${id}`;
const send = (id: string, options: { query?: string; text?: string; raw?: string; type?: string; as?: "other" } = {}) => call(piece, {
  ...(options.text === undefined ? { raw: options.raw ?? "x".repeat(100), headers: { "content-type": options.type ?? "audio/wav" } } : { body: { text: options.text } }),
  url: `${at(id)}/pieces?${options.query ?? "track=them&at=1000&long=2000&language=en"}`, params: { id }, as: options.as,
});
const lines = () => db.query("select track, at_ms, text, speaker from meeting_lines order by at_ms");

describe("recording", () => {
  it("does not start before the person says that everyone knows", async () => {
    expect((await begin({ told: false })).status).toBe(400);
    expect((await begin()).status).toBe(200);
  });

  it("turns sound into words, keeps the words and counts the time, and never keeps the sound", async () => {
    const { id } = (await begin()).json;
    says = "Oak for the long wall.";
    expect(await send(id)).toMatchObject({ status: 200, json: { text: "Oak for the long wall." } });
    expect(asked[0]).toMatchObject({ language: "en", input_audio: { format: "wav" } });
    expect(await lines()).toEqual([{ track: "them", at_ms: 1000, text: "Oak for the long wall.", speaker: "" }]);
    expect(await db.query("select kind, audio_seconds::float as seconds from companion_turns")).toEqual([{ kind: "meeting", seconds: 2 }]);
    // The same piece again, after a lost answer, is not stored twice.
    await send(id);
    expect(await lines()).toHaveLength(1);
  });

  it("takes words that were found on the person's computer, without asking a model", async () => {
    const { id } = (await begin()).json;
    expect((await send(id, { text: "Painted shelves, please." })).json).toEqual({ text: "Painted shelves, please." });
    expect(asked).toEqual([]);
  });

  it("says that there is no AI, so that the browser can listen by itself", async () => {
    const { id } = (await begin()).json;
    delete process.env.LLM_API_KEY;
    expect(await send(id)).toMatchObject({ status: 503, json: { code: "no_ai" } });
  });

  it("refuses what is not a piece of a recording", async () => {
    const { id } = (await begin()).json;
    expect((await send(id, { query: "track=boss&at=0&long=5" })).status).toBe(400);
    expect((await send(id, { type: "text/html" })).status).toBe(415);
    expect((await send(id, { raw: "short" })).status).toBe(400);
    expect((await send(id, { raw: "x".repeat(1_200_000) })).status).toBe(413);
    expect((await send(id, { as: "other" })).status).toBe(404);
    expect(asked).toEqual([]);
  });

  it("is closed once, asks the worker for the notes, and takes no more pieces", async () => {
    const { id } = (await begin()).json;
    await send(id, { text: "Oak, then." });
    expect(await call(finish, { body: { seconds: 65 }, url: `${at(id)}/finish`, params: { id } })).toMatchObject({ status: 200, json: { empty: false } });
    expect(await send(id, { text: "Too late." })).toMatchObject({ status: 409, json: { code: "finished" } });
    expect((await call(state, { url: at(id), params: { id } })).json).toMatchObject({ status: "queued" });
    expect(await db.query("select count(*)::int as n from jobs where type = $1", [NOTES_JOB])).toEqual([{ n: 1 }]);
  });

  it("names a speaker everywhere, writes the notes again, and deletes everything that was said", async () => {
    await addRecordingSample(db, ACCOUNT, USER);
    const [{ id }] = await db.query<{ id: string }>("select id from meeting_recordings") as [{ id: string }];
    expect((await call(speaker, { method: "PUT", body: { track: "them", atMs: 2_000, name: "Nora Hill", everywhere: true }, url: `${at(id)}/speaker`, params: { id } })).status).toBe(200);
    const named = await db.query("select distinct speaker from meeting_lines where track = 'them'");
    expect(named).toContainEqual({ speaker: "Nora Hill" });
    expect((await call(again, { method: "POST", url: `${at(id)}/notes`, params: { id } })).status).toBe(200);
    expect((await call(away, { method: "DELETE", url: at(id), params: { id } })).status).toBe(200);
    expect(await lines()).toEqual([]);
    // What was agreed stays with the meeting.
    expect(await db.query("select count(*)::int as n from meeting_decisions")).toEqual([{ n: 2 }]);
  });
});

describe("which calls are offered", () => {
  const settings = (calls: string | null) => call(saveSettings, { method: "PUT", body: { calls, notes: true, email: false, draft: true }, url: "/api/meetings/record-settings" });
  it("offers calls as the person chose, and one call can differ", async () => {
    const soon = new Date(Date.now() + 3_600_000);
    await db.query("insert into meetings (id, mail_account_id, origin, title, location, starts_at, ends_at) values ('mtg_call', $1, 'own', 'Weekly call', 'https://meet.google.com/abc-defg-hij', $2, $3)", [ACCOUNT, soon, new Date(soon.getTime() + 1_800_000)]);
    const offered = async () => (await call(coming, { url: "/api/meetings/coming" })).json.calls;
    expect(await offered()).toEqual([]);
    expect((await settings("all")).status).toBe(200);
    expect(await offered()).toEqual([expect.objectContaining({ title: "Weekly call", link: { url: "https://meet.google.com/abc-defg-hij", name: "Google Meet" } })]);
    const ref = (await offered())[0].ref as string;
    expect((await call(offer, { method: "PUT", body: { on: false }, url: `/api/meetings/${ref}/record`, params: { id: ref } })).status).toBe(200);
    expect(await offered()).toEqual([]);
    expect((await settings("sometimes")).status).toBe(400);
  });
});
