import { execFile } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGuard, type GuardOptions } from "./guard";
import { BrowserError, type BrowserHost, type CommandResult } from "./host";

const SESSION = /^[a-z0-9-]{4,60}$/;
const cli = () => createRequire(import.meta.url).resolve("agent-browser/bin/agent-browser.js");

/**
 * A browser on the computer the worker runs on. Meant for development: pages
 * from strangers run next to the app. Chrome gets its own empty profile, no
 * environment variables of ours, and no way to the network but the guard.
 */
export function createLocalHost(options: GuardOptions & { browserPath: string; folder?: string }): BrowserHost & { close(): void } {
  const folder = options.folder ?? join(tmpdir(), "inbox-browser");
  let guard: ReturnType<typeof startGuard> | null = null;
  const home = (session: string) => {
    if (!SESSION.test(session)) throw new BrowserError("The browser session is not valid.");
    return join(folder, session);
  };
  const run = async (session: string, args: string[], timeoutMs: number): Promise<CommandResult> => {
    const { port } = await (guard ??= startGuard(options));
    const own = home(session);
    const launch = ["--session", session, "--proxy", `http://127.0.0.1:${port}`, "--proxy-bypass", "<-loopback>", "--args", "--webrtc-ip-handling-policy=disable_non_proxied_udp"];
    return new Promise((done) => {
      execFile(process.execPath, [cli(), ...launch, ...args], {
        timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, cwd: own,
        // Nothing of the app's own environment: no database address, no keys.
        env: { PATH: process.env.PATH ?? "", HOME: own, LANG: "C.UTF-8", AGENT_BROWSER_EXECUTABLE_PATH: options.browserPath, AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_IDLE_TIMEOUT: "35m" },
      }, (error, stdout, stderr) => {
        const late = !!error && "killed" in error && error.killed;
        done({ code: error ? 1 : 0, stdout, stderr: late ? "timed out" : stderr });
      });
    });
  };
  return {
    kind: "local",
    async start(name) {
      await mkdir(home(name), { recursive: true, mode: 0o700 });
      return name;
    },
    ready: async () => "ready",
    run,
    picturePath: (session) => join(home(session), "page.jpg"),
    picture: async (session) => readFile(join(home(session), "page.jpg")).catch(() => null),
    async stop(session) {
      await run(session, ["close"], 10_000).catch(() => {});
      await rm(home(session), { recursive: true, force: true }).catch(() => {});
    },
    close: () => {
      void guard?.then((open) => open.close());
      guard = null;
    },
  };
}
