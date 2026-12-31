import { createSandboxStore, listCleanupPresets, listCleanupRuns, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as preset from "@/app/api/cleanup/presets/[id]/route";
import * as presets from "@/app/api/cleanup/presets/route";
import * as items from "@/app/api/cleanup/runs/[id]/items/route";
import * as run from "@/app/api/cleanup/runs/[id]/route";
import * as runs from "@/app/api/cleanup/runs/route";
import * as fill from "@/app/api/cleanup/sandbox-fill/route";
import * as matches from "@/app/api/cleanup/scans/[id]/matches/route";
import * as scan from "@/app/api/cleanup/scans/[id]/route";
import * as scans from "@/app/api/cleanup/scans/route";
import { COUNTERS } from "@/lib/nav-badges";
import { ACCOUNT, OTHER, call, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const CRITERIA = { scope: "inbox", mode: "all", conditions: [{ kind: "older_than", amount: 1, unit: "months" }], excludeStarred: true, excludeReplied: true, safetyDays: 7 };
const jobs = () => db.query("select type, payload from jobs order by id");

/** A preview the worker has finished, with `count` matches. */
async function finishedScan(count = 2): Promise<string> {
  const made = await call(scans.POST, { body: { criteria: CRITERIA, action: { kind: "mark_read" } } });
  expect(made.status).toBe(200);
  const id = made.json.scanId as string;
  await db.query("insert into cleanup_scan_matches (scan_id, thread_id, sender, subject, last_activity_at) select $1, 't' || n, 'a@shop.test', 'Issue ' || n, now() - make_interval(days => 100 + n) from generate_series(1, $2::int) n", [id, count]);
  await db.query("update cleanup_scans set status = 'done', matched = $2, scanned = $2, finished_at = now() where id = $1", [id, count]);
  return id;
}

describe("cleanup routes", () => {
  it("queue a preview, refuse bad criteria, and change no mail", async () => {
    await createSandboxStore(db, ACCOUNT).insert({ id: "m1", threadId: "t1", kind: "inbound", fromName: null, fromEmail: "a@shop.test", toEmail: "me@x.test", subject: "s", body: "b", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(0) });
    for (const body of [null, {}, { criteria: { ...CRITERIA, safetyDays: 0 } }, { criteria: { ...CRITERIA, conditions: [] } }, { criteria: { ...CRITERIA, conditions: [{ kind: "from", value: "nonsense" }] } }, { criteria: CRITERIA, action: { kind: "delete" } }]) {
      const refused = await call(scans.POST, { body });
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(refused.json.error).toEqual(expect.any(String));
    }
    expect(await jobs()).toHaveLength(0);
    const id = await finishedScan();
    expect((await jobs()).map((job) => job.type)).toEqual(["cleanup-scan"]);
    const seen = await call(scan.GET, { params: { id } });
    expect(seen.json.scan).toMatchObject({ status: "done", matched: 2, action: { kind: "mark_read" } });
    expect(seen.json.breakdown.bySender).toEqual([{ sender: "a@shop.test", name: null, count: 2 }]);
    expect((await call(matches.GET, { params: { id }, url: "/?limit=1" })).json).toMatchObject({ total: 2, matches: [{ threadId: "t2" }] });
    expect((await call(matches.GET, { params: { id }, url: "/?limit=9999" })).status).toBe(400);
    expect((await db.query("select archived, is_read from sandbox_messages"))[0]).toEqual({ archived: false, is_read: false });
  });

  it("start a run only with the exact count, only for the preview's owner, and take its commands", async () => {
    const scanId = await finishedScan();
    const body = { scanId, action: { kind: "archive" }, expectedCount: 2 };
    expect((await call(runs.POST, { body: { ...body, expectedCount: 3 } })).status).toBe(409);
    expect((await call(runs.POST, { body: { ...body, action: { kind: "trash" } } })).status).toBe(400);
    expect((await call(runs.POST, { body, as: "other" })).json.error).toBe("That preview was not found.");
    const made = await call(runs.POST, { body });
    expect(made).toMatchObject({ status: 200, json: { total: 2 } });
    const params = { id: made.json.runId as string };
    expect((await call(run.GET, { params })).json.run).toMatchObject({ status: "queued", total: 2, processed: 0 });
    expect((await call(items.GET, { params, url: "/?status=pending" })).json.items).toHaveLength(2);
    expect((await call(items.GET, { params, url: "/?status=everything" })).status).toBe(400);
    expect((await call(run.POST, { params, body: { do: "delete" } })).status).toBe(400);
    expect((await call(run.POST, { params, body: { do: "undo" } })).status).toBe(409);
    expect((await call(run.POST, { params, body: { do: "pause" } })).status).toBe(200);
    expect(await listCleanupRuns(db, OTHER)).toEqual([]);
    expect((await call(runs.GET, { as: "other" })).json).toEqual({ runs: [] });
  });

  it("save, change, schedule, resume and delete a saved cleanup, each person their own", async () => {
    const made = await call(presets.POST, { body: { name: "Mine", criteria: CRITERIA, action: { kind: "archive" } } });
    expect(made.status).toBe(200);
    const params = { id: made.json.presetId as string };
    expect((await call(presets.POST, { body: { name: "mine", criteria: CRITERIA, action: { kind: "archive" } } })).status).toBe(400);
    expect((await call(preset.PATCH, { params, method: "PATCH", body: {} })).status).toBe(400);
    expect((await call(preset.PATCH, { params, method: "PATCH", body: { schedule: "monthly", scheduleCap: 20 } })).json.preset).toMatchObject({ schedule: "monthly", scheduleCap: 20, nextRunAt: expect.any(String) });
    expect((await call(preset.PATCH, { params, method: "PATCH", body: { resume: true } })).status).toBe(409);
    expect((await call(scans.POST, { as: "other", body: { criteria: CRITERIA, presetId: params.id } })).status).toBe(400);
    expect((await call(presets.GET, { as: "other" })).json).toEqual({ presets: [] });

    await db.query("update cleanup_presets set paused_at = now()");
    expect(await COUNTERS.cleanup.count(db, ACCOUNT)).toBe(1);
    expect(await COUNTERS.cleanup.count(db, OTHER)).toBe(0);
    expect((await call(preset.PATCH, { params, method: "PATCH", body: { resume: true } })).status).toBe(200);
    expect(await COUNTERS.cleanup.count(db, ACCOUNT)).toBe(0);

    expect((await call(preset.DELETE, { params, method: "DELETE" })).status).toBe(200);
    expect(await listCleanupPresets(db, ACCOUNT)).toEqual([]);
  });

  it("fill only a sandbox mailbox, only the caller's, without queueing anything", async () => {
    expect((await call(fill.POST, { body: { count: 0 } })).status).toBe(400);
    expect((await call(fill.POST, { body: { count: 25 } })).json).toMatchObject({ ok: true, threads: 25 });
    expect(await jobs()).toHaveLength(0);
    expect((await db.query("select distinct mail_account_id as id from sandbox_messages"))).toEqual([{ id: ACCOUNT }]);
    await reset(db, "composio");
    expect((await call(fill.POST, { body: { count: 25 } })).status).toBe(403);
    expect((await call(fill.POST, { as: "nobody", body: { count: 25 } })).status).toBe(401);
  });
});
