import type { Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as undo } from "@/app/api/actions/[id]/undo/route";
import { POST as decide } from "@/app/api/approvals/[id]/route";
import { POST as bulk } from "@/app/api/approvals/bulk/route";
import { ACCOUNT, OTHER, actionRow, addAction, call, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

describe("POST /api/approvals/[id]", () => {
  it("refuses a body that is not a decision", async () => {
    const { actionId } = await addAction(db, ACCOUNT);
    for (const body of [{}, { decision: "maybe" }, { decision: "approve", edited: { body: "x".repeat(10001) } }]) {
      const result = await call(decide, { params: { id: actionId }, body });
      expect(result.status).toBe(400);
      expect(result.json.error).toBeTruthy();
    }
    expect((await call(decide, { params: { id: actionId }, raw: "not json" })).status).toBe(400);
    expect((await actionRow(db, actionId)).status).toBe("awaiting_approval");
  });

  it("answers not found for another account's action and leaves it alone", async () => {
    const theirs = await addAction(db, OTHER);
    for (const decision of ["approve", "reject"]) {
      expect((await call(decide, { params: { id: theirs.actionId }, body: { decision } })).status).toBe(404);
    }
    expect((await call(decide, { params: { id: "act_missing" }, body: { decision: "approve" } })).status).toBe(404);
    expect((await actionRow(db, theirs.actionId)).status).toBe("awaiting_approval");
    expect(await jobsOfType(db, "execute-action")).toHaveLength(0);
  });

  it("approves once, queues the work, and keeps only edited text", async () => {
    const { actionId } = await addAction(db, ACCOUNT, { type: "reply", tier: 3, params: { to: "billing@shop.test", subject: "Re: Your receipt", body: "Thanks" } });
    const result = await call(decide, { params: { id: actionId }, body: { decision: "approve", edited: { body: "Thank you!" } } });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ ok: true });
    const row = await actionRow(db, actionId);
    expect(row.status).toBe("pending");
    expect(row.params).toMatchObject({ to: "billing@shop.test", body: "Thank you!" });
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
    // A second press finds nothing waiting.
    expect((await call(decide, { params: { id: actionId }, body: { decision: "approve" } })).status).toBe(409);
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
  });

  it("rejects without queueing anything", async () => {
    const { actionId } = await addAction(db, ACCOUNT);
    expect((await call(decide, { params: { id: actionId }, body: { decision: "reject" } })).status).toBe(200);
    expect((await actionRow(db, actionId)).status).toBe("rejected");
    expect(await jobsOfType(db, "execute-action")).toHaveLength(0);
  });
});

describe("POST /api/approvals/bulk", () => {
  it("refuses an empty, oversized or malformed list", async () => {
    const tooMany = Array.from({ length: 201 }, (_, index) => ({ id: `a${index}`, decision: "approve" }));
    for (const body of [{}, { items: [] }, { items: tooMany }, { items: [{ id: "", decision: "approve" }] }, { items: [{ id: "a", decision: "later" }] }]) {
      const result = await call(bulk, { body });
      expect(result.status).toBe(400);
      expect(result.json.error).toMatch(/between 1 and 200/);
    }
  });

  it("decides the account's items and reports the rest as not found", async () => {
    const mine = await addAction(db, ACCOUNT);
    const second = await addAction(db, ACCOUNT);
    const theirs = await addAction(db, OTHER);
    const result = await call(bulk, {
      body: { items: [{ id: mine.actionId, decision: "approve" }, { id: second.actionId, decision: "reject" }, { id: theirs.actionId, decision: "approve" }, { id: "act_missing", decision: "reject" }] },
    });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ ok: false, done: 2, failed: 2 });
    const outcome = Object.fromEntries(result.json.results.map((entry: { id: string; ok: boolean; outcome: string }) => [entry.id, entry]));
    expect(outcome[mine.actionId].ok).toBe(true);
    expect(outcome[second.actionId].ok).toBe(true);
    expect(outcome[theirs.actionId]).toMatchObject({ ok: false, outcome: "not_found" });
    expect(outcome.act_missing).toMatchObject({ ok: false, outcome: "not_found" });
    expect((await actionRow(db, mine.actionId)).status).toBe("pending");
    expect((await actionRow(db, second.actionId)).status).toBe("rejected");
    expect((await actionRow(db, theirs.actionId)).status).toBe("awaiting_approval");
  });

  it("is safe to send twice", async () => {
    const mine = await addAction(db, ACCOUNT);
    const body = { items: [{ id: mine.actionId, decision: "approve" }] };
    expect((await call(bulk, { body })).json).toMatchObject({ ok: true, done: 1, failed: 0 });
    const again = await call(bulk, { body });
    expect(again.status).toBe(200);
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
  });
});

describe("POST /api/actions/[id]/undo", () => {
  it("answers not found for another account's action", async () => {
    const theirs = await addAction(db, OTHER, { status: "applied", inverse: { type: "unarchive" } });
    expect((await call(undo, { params: { id: theirs.actionId }, method: "POST" })).status).toBe(404);
    expect((await call(undo, { params: { id: "act_missing" }, method: "POST" })).status).toBe(404);
    expect(await jobsOfType(db, "undo-action")).toHaveLength(0);
  });

  it("refuses what cannot be undone: not applied yet, or nothing to reverse", async () => {
    const waiting = await addAction(db, ACCOUNT);
    const sent = await addAction(db, ACCOUNT, { status: "applied", type: "reply", tier: 3, inverse: null });
    for (const id of [waiting.actionId, sent.actionId]) {
      const result = await call(undo, { params: { id }, method: "POST" });
      expect(result.status).toBe(409);
      expect(result.json.error).toMatch(/cannot be undone/);
    }
    expect(await jobsOfType(db, "undo-action")).toHaveLength(0);
  });

  it("queues one undo for an applied, reversible action", async () => {
    const done = await addAction(db, ACCOUNT, { status: "applied", inverse: { type: "unarchive" } });
    expect((await call(undo, { params: { id: done.actionId }, method: "POST" })).json).toEqual({ ok: true });
    await call(undo, { params: { id: done.actionId }, method: "POST" });
    const jobs = await jobsOfType(db, "undo-action");
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toEqual({ actionId: done.actionId });
  });
});
