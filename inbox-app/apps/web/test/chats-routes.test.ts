import { createSession, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE as remove, GET as read, PUT as keep } from "@/app/api/assistant/chats/[id]/route";
import { GET as list } from "@/app/api/assistant/chats/route";
import { forKeeping, type Turn } from "@/components/companion/conversation";
import { ACCOUNT, call, reset, setupDb, type Caller } from "./helpers";

/** Chats with the assistant are kept per person, also inside a mailbox that several people share. */
let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const params = { id: "chat-0001" };
const said = (content: string) => ({ messages: [{ id: "u1", role: "user", content }, { id: "a1", role: "assistant", content: "Yes" }] });
const put = (body: unknown, options: object = {}) => call(keep, { method: "PUT", params, body, ...options });

describe("chats", () => {
  it("are kept under the first thing said, read back, and deleted", async () => {
    expect((await put(said("  Post this\n in Slack "))).status).toBe(200);
    expect((await put({ messages: [...said("Post this in Slack").messages, { id: "u2", role: "user", content: "Thanks" }] })).status).toBe(200);
    expect((await call(list, { method: "GET" })).json.chats).toMatchObject([{ id: params.id, title: "Post this in Slack" }]);
    expect((await call(read, { method: "GET", params })).json.messages).toHaveLength(3);
    expect((await call(remove, { method: "DELETE", params })).status).toBe(200);
    expect((await call(read, { method: "GET", params })).status).toBe(404);
  });
  it("are closed to everybody else, a colleague in the same mailbox included", async () => {
    await put(said("Private"));
    await db.query("insert into users (id, email) values ('user_mate', 'mate@mycompany.test')");
    await db.query("insert into mailbox_members (mailbox_id, user_id, role) values ($1, 'user_mate', 'admin')", [ACCOUNT]);
    const mate = { token: (await createSession(db, { userId: "user_mate", method: "dev", userAgent: "vitest" })).token };
    for (const as of ["other", mate] as Caller[]) {
      expect((await call(list, { method: "GET", as })).json.chats).toEqual([]);
      expect((await call(read, { method: "GET", params, as })).status).toBe(404);
      expect((await put(said("Overwritten"), { as })).status).toBe(404);
      expect((await call(remove, { method: "DELETE", params, as })).status).toBe(404);
    }
    expect((await call(read, { method: "GET", params })).json.messages[0].content).toBe("Private");
  });
  it("refuses what is not a conversation", async () => {
    for (const body of [{ messages: [] }, { messages: [{ id: "x", role: "system", content: "x" }] }, said("x".repeat(600_000))]) expect((await put(body)).status).toBe(400);
  });
  it("does not store what was looked up, only the cards", () => {
    const call = (id: string, name: string) => ({ id: `a-${id}`, role: "assistant", toolCalls: [{ id, function: { name, arguments: "{}" } }] });
    const turns: Turn[] = [{ id: "u", role: "user", content: "Hi" }, call("1", "read_mail"), { id: "t1", role: "tool", toolCallId: "1", content: JSON.stringify({ body: "the secret text" }) }, call("2", "read_mail")];
    const kept = forKeeping(turns);
    expect(JSON.stringify(kept)).not.toContain("secret");
    expect(kept.map((turn) => turn.id)).toEqual(["u", "a-1", "t1"]);
  });
});
