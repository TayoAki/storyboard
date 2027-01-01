import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BrowserError, BrowserSession, browserHostFromEnv, createRenderHost, shellQuote } from "../src";

/** A stand-in for Render's client, written from its published types. It has never met the real service. */
function fake(options: { snapshot?: boolean; status?: string; state?: string; answers?: Record<string, unknown>; fail?: number } = {}) {
  const calls: string[] = [];
  let state = options.state ?? "none";
  const client = {
    async create(input: any) {
      calls.push(input.snapshotName ? "create from snapshot" : "create plain");
      if (options.fail) throw Object.assign(new Error("no"), { statusCode: options.fail });
      if (input.snapshotName && !options.snapshot) throw Object.assign(new Error("no snapshot"), { statusCode: 404 });
      return { id: "sbx-1" };
    },
    async get() { return { status: options.status ?? "running" }; },
    async *exec(_id: string, command: string) {
      calls.push(command);
      const set = /echo (\w+) > \S+\/state$/.exec(command);
      if (set) state = set[1]!;
      if (command.startsWith("cat ")) yield { type: "output", stream: "stdout", data: `${state}\n` };
      const key = Object.keys(options.answers ?? {}).find((part) => command.includes(part));
      if (key) yield { type: "output", stream: "stdout", data: JSON.stringify({ success: true, data: options.answers![key] }) };
      yield { type: "exit", exit_code: 0 };
    },
    async upload(_id: string, path: string) { calls.push(`upload ${path}`); },
    async download() { return { data: Buffer.from([0xff, 0xd8, 1]) }; },
    async terminate() { calls.push("terminate"); throw Object.assign(new Error("gone"), { statusCode: 404 }); },
    snapshots: { async create(input: any) { calls.push(`snapshot ${input.kind}`); return {}; } },
  };
  return { calls, set: (next: string) => (state = next), host: createRenderHost({ apiKey: "k", client: client as never }) };
}

describe("the Render browser", () => {
  it("installs once, keeps a snapshot, and never waits inside a call", async () => {
    const { host, calls, set } = fake();
    const id = await host.start("run");
    expect(calls).toEqual(["create from snapshot", "create plain"]);
    expect(await host.ready(id)).toBe("waiting");
    expect(calls.some((call) => call.startsWith("nohup setsid"))).toBe(true);
    const before = calls.length;
    expect(await host.ready(id)).toBe("waiting"); // still installing: only looks
    expect(calls.length).toBe(before + 1);
    set("installed");
    expect(await host.ready(id)).toBe("ready");
    expect(calls).toContain("snapshot filesystem");
    await host.stop(id); // already gone: fine
  });
  it("starts from the snapshot when there is one", async () => {
    const { host, calls } = fake({ snapshot: true, state: "ready" });
    expect(await host.ready(await host.start("run"))).toBe("ready");
    expect(calls).not.toContain("create plain");
  });
  it("says what is wrong in plain words and never shows the key", async () => {
    await expect(fake({ fail: 401 }).host.start("run")).rejects.toThrow(/RENDER_API_KEY/);
    await expect(fake({ fail: 429 }).host.start("run")).rejects.toThrow(/busy/);
    await expect(fake({ status: "errored" }).host.ready("x")).rejects.toThrow(BrowserError);
    await expect(fake({ state: "failed" }).host.ready("x")).rejects.toThrow(/could not be installed/);
  });
  it("passes text from a page or a model as one quoted argument", async () => {
    const nasty = `'; rm -rf / #$(id)\`id\`\n"x"`;
    expect(execFileSync("bash", ["-c", `printf %s ${shellQuote(nasty)}`]).toString()).toBe(nasty);
    const { host, calls } = fake({ answers: { fill: {} } });
    await new BrowserSession(host, "x").perform({ type: "type", ref: "e1", text: nasty, enter: false });
    expect(calls.at(-1)).toContain(`'fill' '@e1' '--' ${shellQuote(nasty)}`);
    expect(calls.at(-1)).toContain("runuser -u browser");
  });
  it("reads a page", async () => {
    const { host } = fake({ answers: { "'snapshot'": { snapshot: '- button "Go" [ref=e1]', refs: { e1: { name: "Go", role: "button" } } }, "'url'": { url: "https://a.com/" }, "'title'": { title: "A" }, "'read'": { content: "Hello" }, "'screenshot'": {} } });
    const session = new BrowserSession(host, "x");
    expect(await session.view()).toEqual({ url: "https://a.com/", title: "A", controls: '- button "Go" [ref=e1]', text: "Hello", elements: { e1: { role: "button", name: "Go" } } });
    expect(await session.picture()).toHaveLength(3);
  });
});

describe("which browser is used", () => {
  const isPublic = () => true;
  it("is off without settings, and never a local one in production unless allowed", () => {
    expect(browserHostFromEnv(isPublic, {})).toBeNull();
    expect(browserHostFromEnv(isPublic, { BROWSER_PATH: "/x" })?.kind).toBe("local");
    expect(browserHostFromEnv(isPublic, { BROWSER_PATH: "/x", NODE_ENV: "production" })).toBeNull();
    expect(browserHostFromEnv(isPublic, { BROWSER_PATH: "/x", NODE_ENV: "production", ALLOW_LOCAL_BROWSER: "1" })?.kind).toBe("local");
    expect(browserHostFromEnv(isPublic, { BROWSER_PATH: "/x", RENDER_API_KEY: "k" })?.kind).toBe("render");
  });
});
