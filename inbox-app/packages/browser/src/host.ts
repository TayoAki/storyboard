import type { BrowseAction, PageElement } from "@app/core";

/**
 * A machine with a browser on it. Two kinds exist: a throwaway Render sandbox
 * (render.ts) and a browser on this computer, for development (local.ts).
 * Both run the same command-line browser, agent-browser, so everything above
 * this line is the same for both.
 *
 * A host is asked for one short thing at a time and holds nothing between
 * calls except what `session` names: the worker stores that and can go on
 * with other work, or be restarted, between two steps.
 */
export type CommandResult = { code: number; stdout: string; stderr: string };
export interface BrowserHost {
  readonly kind: "render" | "local";
  /** Ask for a machine. Returns at once. */
  start(name: string): Promise<string>;
  /** "waiting" while the machine is still being made ready. Throws BrowserError when it never will be. */
  ready(session: string): Promise<"ready" | "waiting">;
  /** Run the browser with these arguments. Nothing in them reaches a shell unquoted. */
  run(session: string, args: string[], timeoutMs: number): Promise<CommandResult>;
  /** The picture the last `screenshot` command saved. */
  picture(session: string): Promise<Uint8Array | null>;
  /** Where `screenshot` should write. */
  picturePath(session: string): string;
  /** Throw the machine away. Never fails for one that is already gone. */
  stop(session: string): Promise<void>;
}

/** Something went wrong that the person can be told as it is. */
export class BrowserError extends Error {
  constructor(message: string, readonly gone = false) {
    super(message);
    this.name = "BrowserError";
  }
}

export type PageView = { url: string; title: string; controls: string; text: string; elements: Record<string, PageElement> };

/** The browser on one host, for one run. */
export class BrowserSession {
  constructor(private readonly host: BrowserHost, private readonly session: string) {}

  private async command<T = Record<string, unknown>>(args: string[], timeoutMs = 30_000): Promise<T> {
    const result = await this.host.run(this.session, ["--json", ...args], timeoutMs);
    const line = result.stdout.trim().split("\n").filter((text) => text.startsWith("{")).at(-1);
    let answer: { success?: boolean; data?: T; error?: unknown } | null = null;
    try {
      answer = line ? JSON.parse(line) : null;
    } catch {
      answer = null;
    }
    if (answer?.success && answer.data) return answer.data;
    throw new BrowserError(plain(answer?.error ?? result.stderr));
  }

  async view(): Promise<PageView> {
    const snapshot = await this.command<{ snapshot?: string; refs?: Record<string, { name?: string; role?: string }>; origin?: string }>(["snapshot", "-i", "-u"]);
    const [address, title, read] = await Promise.all([
      this.command<{ url?: string }>(["get", "url"]),
      this.command<{ title?: string }>(["get", "title"]).catch(() => ({ title: "" })),
      this.command<{ content?: string }>(["read"]).catch(() => ({ content: "" })),
    ]);
    const elements: Record<string, PageElement> = {};
    for (const [ref, found] of Object.entries(snapshot.refs ?? {})) elements[ref] = { role: String(found.role ?? ""), name: String(found.name ?? "").slice(0, 500) };
    return { url: address.url ?? snapshot.origin ?? "", title: (title.title ?? "").slice(0, 300), controls: (snapshot.snapshot ?? "").slice(0, 64_000), text: (read.content ?? "").slice(0, 64_000), elements };
  }

  /** Do one step that was already ruled on. Text after `--` is taken literally. */
  async perform(action: BrowseAction): Promise<void> {
    switch (action.type) {
      case "open": return void (await this.command(["open", action.url], 45_000));
      case "click": return void (await this.command(["click", `@${action.ref}`]));
      case "type":
        await this.command(["fill", `@${action.ref}`, "--", action.text]);
        if (action.enter) await this.command(["press", "Enter"]);
        return;
      case "select": return void (await this.command(["select", `@${action.ref}`, "--", action.value]));
      case "scroll": return void (await this.command(["scroll", action.direction, "700"]));
      case "back": return void (await this.command(["back"]));
      case "done": return;
    }
  }

  /** Give a page that was just changed a moment to settle. Never fails: a busy page is read as it is. */
  async settle(): Promise<void> {
    await this.command(["wait", "--load", "load"], 8_000).catch(() => {});
    await this.command(["wait", "400"], 3_000).catch(() => {});
  }

  /** A small JPEG of what is on the screen, or null when none could be made. */
  async picture(): Promise<Uint8Array | null> {
    try {
      await this.command(["--screenshot-format", "jpeg", "--screenshot-quality", "55", "screenshot", this.host.picturePath(this.session)], 15_000);
      const bytes = await this.host.picture(this.session);
      // Only ever a JPEG, and a small one: it is stored and shown in the app.
      return bytes && bytes.length < 700_000 && bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
    } catch {
      return null;
    }
  }
}

/** What the browser says went wrong, without addresses, in words a person can read. */
function plain(error: unknown): string {
  const text = typeof error === "string" ? error : JSON.stringify(error ?? "");
  if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_BLOCKED|ERR_PROXY/i.test(text)) return "That address could not be opened. It may be private, or refused by the network.";
  if (/ERR_NAME_NOT_RESOLVED/i.test(text)) return "There is no site at that address.";
  if (/ERR_CERT|SSL/i.test(text)) return "The site’s certificate could not be trusted.";
  if (/no longer loaded|not found|unknown ref|stale/i.test(text)) return "That is not on the page any more.";
  if (/cover|intercept|obscur/i.test(text)) return "Something else on the page is in the way.";
  if (/time(d)? ?out/i.test(text)) return "The page took too long.";
  return "The browser could not do that.";
}
