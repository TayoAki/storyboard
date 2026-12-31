import { afterEach, describe, expect, it, vi } from "vitest";
import { ComposioGmailProvider, MemorySandboxStore, SandboxMailProvider, type SandboxMessage } from "../src";

const message = (id: string, minutesAgo: number, kind: SandboxMessage["kind"] = "inbound"): SandboxMessage => ({
  id, threadId: `t_${id}`, kind, fromName: null, fromEmail: "a@x.test", toEmail: "me@x.test", subject: id, body: "",
  labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(Date.now() - minutesAgo * 60_000),
});

describe("listRecentMessageIds", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sandbox: newest received messages first, never sent mail or drafts", async () => {
    const store = new MemorySandboxStore();
    for (const m of [message("old", 30), message("new", 1), message("mid", 10), message("sent", 0, "sent"), message("draft", 0, "draft")]) await store.insert(m);
    const provider = new SandboxMailProvider(store, "me@x.test");
    expect(await provider.listRecentMessageIds(10)).toEqual(["new", "mid", "old"]);
    expect(await provider.listRecentMessageIds(2)).toEqual(["new", "mid"]);
  });

  it("composio: asks for ids only and follows nextPageToken up to the limit", async () => {
    const calls: any[] = [];
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      calls.push({ url, args: body.arguments });
      const page = body.arguments.page_token === "p2" ? { messages: [{ id: "c" }, { messageId: "d" }] } : { messages: [{ messageId: "a" }, { id: "b" }], nextPageToken: "p2" };
      return new Response(JSON.stringify({ successful: true, data: page }), { status: 200 });
    });
    const provider = new ComposioGmailProvider({ apiKey: "k", userId: "u", connectedAccountId: "ca", ownerEmail: "me@x.test" });
    expect(await provider.listRecentMessageIds(3)).toEqual(["a", "b", "c"]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain("/tools/execute/GMAIL_FETCH_EMAILS");
    expect(calls[0].args).toMatchObject({ ids_only: true, max_results: 3 });
    expect(calls[1].args).toMatchObject({ page_token: "p2", max_results: 1 });
  });
});
