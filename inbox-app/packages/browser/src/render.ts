import { createHash } from "node:crypto";
import { Render, type SandboxExecEvent } from "@renderinc/sdk";
import { BrowserError, type BrowserHost, type CommandResult } from "./host";
import { INSTALL_SCRIPT } from "./render-install";

/**
 * A throwaway machine on Render for each run (https://render.com/docs/sandboxes).
 * It holds nothing of ours: no key, no mailbox, no way into our network. It is
 * thrown away after the run, and Render ends it by itself after an hour if we
 * never get to it.
 *
 * The first run installs Chrome on a plain machine, which takes a minute or
 * two, and keeps a snapshot. Later runs start from that. The snapshot's name
 * holds a hash of the install script, so a changed script makes a new one.
 */
type Sandboxes = Pick<Render["sandboxes"], "create" | "get" | "exec" | "upload" | "download" | "terminate"> & { snapshots: Pick<Render["sandboxes"]["snapshots"], "create"> };

const SNAPSHOT = `inbox-browser-${createHash("sha256").update(INSTALL_SCRIPT).digest("hex").slice(0, 12)}`;
const LIFETIME = 3600;
const SNAPSHOT_DAYS = 30;
const DIR = "/opt/inbox-browser";
const PICTURE = "/tmp/page.jpg";
const USER = "browser";

/** One argument of a shell command, whatever is in it. */
export const shellQuote = (text: string): string => `'${text.replaceAll("\u0000", "").replaceAll("'", `'\\''`)}'`;
const statusOf = (error: unknown): number | undefined => {
  const found = error as { statusCode?: unknown; status?: unknown } | null;
  const status = found?.statusCode ?? found?.status;
  return typeof status === "number" ? status : undefined;
};

function translate(error: unknown): never {
  const status = statusOf(error);
  if (error instanceof BrowserError) throw error;
  if (status === 401 || status === 403) throw new BrowserError("Render refused the key. Check RENDER_API_KEY in the worker’s settings.");
  if (status === 402) throw new BrowserError("Render says the account cannot start a sandbox. Check its plan and payment.");
  if (status === 404 || status === 410) throw new BrowserError("The browser’s machine is gone.", true);
  if (status === 429) throw new BrowserError("Render is busy or over its limit. Try again in a few minutes.");
  throw new BrowserError("Render could not be reached.");
}

export function createRenderHost(options: { apiKey: string; workspaceId?: string; client?: Sandboxes; fetchImpl?: typeof fetch }): BrowserHost {
  let client: Promise<Sandboxes> | null = options.client ? Promise.resolve(options.client) : null;
  const sandboxes = () => (client ??= connect().catch((error) => { client = null; throw error; }));

  async function connect(): Promise<Sandboxes> {
    const ownerId = options.workspaceId ?? (await onlyWorkspace());
    if (!/^tea-[a-z0-9]+$/.test(ownerId)) throw new BrowserError("RENDER_WORKSPACE_ID must start with “tea-”.");
    return new Render({ token: options.apiKey, ownerId: ownerId as `tea-${string}`, useLocalDev: false }).sandboxes;
  }
  async function onlyWorkspace(): Promise<string> {
    const response = await (options.fetchImpl ?? fetch)("https://api.render.com/v1/owners?limit=20", { headers: { authorization: `Bearer ${options.apiKey}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!response) throw new BrowserError("Render could not be reached.");
    if (!response.ok) translate({ statusCode: response.status });
    const ids = ((await response.json()) as { owner?: { id?: string } }[]).map((entry) => entry.owner?.id).filter((id): id is string => !!id);
    if (ids.length !== 1) throw new BrowserError("The Render key can see several workspaces. Set RENDER_WORKSPACE_ID to the one to use.");
    return ids[0]!;
  }

  async function exec(id: string, command: string, timeoutMs: number): Promise<CommandResult> {
    const api = await sandboxes();
    let stdout = "";
    let stderr = "";
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      for await (const event of (await api.exec(id, command, undefined, signal)) as AsyncIterable<SandboxExecEvent>) {
        if (event.type === "exit") return { code: event.exit_code, stdout, stderr };
        if (event.stream === "stdout") stdout = (stdout + event.data).slice(-4_000_000);
        else stderr = (stderr + event.data).slice(-20_000);
      }
    } catch (error) {
      if (signal.aborted) return { code: 1, stdout, stderr: "timed out" };
      translate(error);
    }
    throw new BrowserError("The browser’s machine stopped answering.");
  }

  return {
    kind: "render",
    async start(name) {
      const api = await sandboxes();
      const common = { name: name.slice(0, 64), timeoutSeconds: LIFETIME, idleTimeoutSeconds: 0, networkPolicy: { type: "allow-all" as const } };
      try {
        return (await api.create({ ...common, snapshotName: SNAPSHOT })).id;
      } catch (error) {
        // No snapshot yet, or it was deleted: start plain and install.
        if (![400, 404, 409, 422].includes(statusOf(error) ?? 0)) translate(error);
      }
      try {
        return (await api.create(common)).id;
      } catch (error) {
        return translate(error);
      }
    },
    async ready(id) {
      const api = await sandboxes();
      const { status } = await api.get(id).catch(translate);
      if (status === "terminated" || status === "errored") throw new BrowserError("The browser’s machine could not be started.", true);
      if (status !== "running") return "waiting";
      const state = (await exec(id, `cat ${DIR}/state 2>/dev/null || echo none`, 20_000)).stdout.trim();
      if (state === "ready") return "ready";
      if (state === "failed") throw new BrowserError("Chrome could not be installed on the browser’s machine.");
      if (state === "installed") {
        // Keep it for next time. This run goes on whether or not that works.
        await exec(id, `echo ready > ${DIR}/state`, 20_000);
        await api.snapshots.create({ sandboxId: id, kind: "filesystem", name: SNAPSHOT, ttlSeconds: SNAPSHOT_DAYS * 86_400 }).catch(() => {});
        return "ready";
      }
      if (state === "none") {
        await exec(id, `mkdir -p ${DIR} && echo installing > ${DIR}/state`, 20_000);
        await api.upload(id, `${DIR}/install.sh`, INSTALL_SCRIPT).catch(translate);
        // In the background: the worker looks in again every few seconds and does other work meanwhile.
        await exec(id, `nohup setsid bash -c 'bash ${DIR}/install.sh && echo installed > ${DIR}/state || echo failed > ${DIR}/state' > ${DIR}/install.log 2>&1 < /dev/null &`, 20_000);
      }
      return "waiting";
    },
    run(id, args, timeoutMs) {
      const env = "HOME=/home/browser AGENT_BROWSER_EXECUTABLE_PATH=/usr/local/bin/chrome-headless-shell AGENT_BROWSER_NO_VERSION_CHECK=1 AGENT_BROWSER_IDLE_TIMEOUT=60m";
      return exec(id, `cd /home/browser && runuser -u ${USER} -- env ${env} agent-browser --session run ${args.map(shellQuote).join(" ")}`, timeoutMs);
    },
    picturePath: () => PICTURE,
    async picture(id) {
      return (await (await sandboxes()).download(id, PICTURE)).data;
    },
    async stop(id) {
      await (await sandboxes()).terminate(id).catch((error: unknown) => {
        if (![404, 410].includes(statusOf(error) ?? 0)) translate(error);
      });
    },
  };
}
