import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createSession, findSession, SESSION_TTL_MS, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as ingestSandbox } from "@/app/api/ingest/sandbox/route";
import { GET as listRules, POST as createRule } from "@/app/api/rules/route";
import { classifyPath, crossSiteProblem, loginPath, PUBLIC_API_ROUTES, safeNextPath } from "@/lib/auth/policy";
import { config } from "@/proxy";
import { ACCOUNT, USER, VALID_RULE, callProxy, callThroughProxy, reset, setupDb, tokenFor } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

describe("signed out", () => {
  it("answers 401 on API routes and never runs the handler", async () => {
    for (const as of ["nobody", { token: "invented" }, { token: "" }] as const) {
      const read = await callThroughProxy(listRules, { path: "/api/rules", as });
      expect(read.status).toBe(401);
      expect(read.json).toEqual({ error: "Sign in to continue." });
      const write = await callThroughProxy(createRule, { path: "/api/rules", as, body: VALID_RULE });
      expect(write.status).toBe(401);
    }
    expect(await db.query("select 1 from rules")).toHaveLength(0);
  });

  it("stops an expired or revoked session at once", async () => {
    const old = await createSession(db, { userId: USER, method: "dev", now: new Date(Date.now() - SESSION_TTL_MS - 1000) });
    expect((await callProxy({ path: "/api/rules", as: { token: old.token } })).status).toBe(401);
    const live = tokenFor("web");
    expect((await callProxy({ path: "/api/rules" })).passed).toBe(true);
    await db.query("delete from sessions where user_id = $1", [USER]);
    const after = await callProxy({ path: "/api/rules", as: { token: live } });
    expect(after.status).toBe(401);
    // The dead cookie is cleared from the browser.
    expect(after.headers.getSetCookie().join()).toMatch(/inbox_session=;/);
  });

  it("sends page requests to the sign-in screen, remembering where they were going", async () => {
    const result = await callProxy({ path: "/rules/abc?tab=2", as: "nobody" });
    expect(result.status).toBe(307);
    expect(result.headers.get("location")).toBe("http://test.local/login?next=%2Frules%2Fabc%3Ftab%3D2");
    // "/" itself is the public home page for a visitor (site-public.test.ts).
    expect((await callProxy({ path: "/?status=failed", as: "nobody" })).headers.get("location")).toBe("http://test.local/login?next=%2F%3Fstatus%3Dfailed");
  });

  it("lets the sign-in screen and its endpoints through, and nothing else", async () => {
    for (const path of ["/login", "/api/auth/google/start", "/api/auth/google/callback?code=x"]) expect((await callProxy({ path, as: "nobody" })).passed, path).toBe(true);
    for (const path of ["/api/auth/dev", "/api/auth/signout"]) expect((await callProxy({ path, as: "nobody", method: "POST" })).passed, path).toBe(true);
    for (const path of ["/api/auth/sessions", "/api/auth/sessions/x", "/api/auth", "/api/auth/dev/extra", "/login/extra", "/api/accounts", "/accounts"]) {
      expect((await callProxy({ path, as: "nobody" })).passed, path).toBe(false);
    }
  });
});

describe("signed in", () => {
  it("passes through to the route, which serves the caller's own mailbox", async () => {
    const result = await callThroughProxy(createRule, { path: "/api/rules", body: VALID_RULE });
    expect(result.status).toBe(200);
    expect((await db.query("select mail_account_id from rules"))[0].mail_account_id).toBe(ACCOUNT);
  });

  it("skips the sign-in screen, going to the remembered same-site address", async () => {
    expect((await callProxy({ path: "/login?next=%2Frules" })).headers.get("location")).toBe("http://test.local/rules");
    expect((await callProxy({ path: "/login?next=https%3A%2F%2Fevil.test%2F" })).headers.get("location")).toBe("http://test.local/");
    expect((await callProxy({ path: "/login?next=%2F%2Fevil.test" })).headers.get("location")).toBe("http://test.local/");
  });

  it("renews a session that has been idle a while and refreshes the cookie's expiry", async () => {
    const quiet = await callProxy({ path: "/rules" });
    expect(quiet.passed).toBe(true);
    expect(quiet.headers.getSetCookie()).toHaveLength(0); // just used: nothing to write

    await db.query("update sessions set last_used_at = now() - interval '2 hours', expires_at = now() + interval '3 days' where user_id = $1", [USER]);
    const renewed = await callProxy({ path: "/rules" });
    expect(renewed.passed).toBe(true);
    const cookie = renewed.headers.getSetCookie().find((line) => line.startsWith("inbox_session="))!;
    expect(cookie).toContain(tokenFor("web")); // same token, later expiry
    expect(cookie.toLowerCase()).toContain("httponly");
    const session = (await findSession(db, tokenFor("web")))!;
    expect(session.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
  });

  it("sends someone with no mailbox to the Mailboxes screen, but not in a loop", async () => {
    await db.query("delete from mail_accounts where id = $1", [ACCOUNT]);
    expect((await callProxy({ path: "/rules" })).headers.get("location")).toBe("http://test.local/accounts");
    expect((await callProxy({ path: "/accounts" })).passed).toBe(true);
    expect((await callProxy({ path: "/accounts/sessions" })).passed).toBe(true);
    expect((await callProxy({ path: "/api/accounts" })).passed).toBe(true);
    expect((await callProxy({ path: "/api/auth/sessions" })).passed).toBe(true);
    // API routes that work on a mailbox say so plainly rather than failing inside the route.
    const api = await callProxy({ path: "/api/rules" });
    expect(api.status).toBe(409);
    expect(api.json.error).toMatch(/No mailbox yet/);
    expect((await callProxy({ path: "/api/accountsx" })).status).toBe(409);
  });
});

describe("paths the proxy does not guard", () => {
  it("leaves health, the API-key API and provider webhooks alone, signed in or not", async () => {
    const exempt = ["/api/health", "/api/v1", "/api/v1/rules", "/api/v1/anything/at/all", "/api/ingest/composio", "/api/telegram/webhook", "/api/slack/events", "/api/mcp", "/_next/static/chunk.js"];
    for (const path of exempt) {
      expect(classifyPath(path), path).toBe("exempt");
      for (const as of ["nobody", "web"] as const) expect((await callProxy({ path, as })).passed, path).toBe(true);
      // No cross-site check either: a webhook has no Origin and proves itself by signature.
      expect((await callProxy({ path, as: "nobody", method: "POST", sameSite: false, headers: { origin: "https://composio.example" } })).passed, path).toBe(true);
    }
  });

  it("does guard the sandbox delivery route, which sits beside the webhooks", async () => {
    const email = { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" };
    expect(classifyPath("/api/ingest/sandbox")).toBe("protected");
    expect(classifyPath("/api/ingest/sandbox/")).toBe("protected");
    expect((await callThroughProxy(ingestSandbox, { path: "/api/ingest/sandbox", as: "nobody", body: email })).status).toBe(401);
    expect((await callThroughProxy(ingestSandbox, { path: "/api/ingest/sandbox", body: email })).status).toBe(200);
    expect(await db.query("select 1 from sandbox_messages where mail_account_id = $1", [ACCOUNT])).toHaveLength(1);
    // Signed in with a real (non-sandbox) mailbox selected: refused by the route.
    await reset(db, "composio");
    expect((await callThroughProxy(ingestSandbox, { path: "/api/ingest/sandbox", body: email })).status).toBe(400);
  });

  it("is not fooled by look-alike paths", () => {
    for (const path of ["/api/healthz", "/api/health/x", "/api/v10/rules", "/api/v1x", "/api/ingestion", "/api/ingest", "/api/ingest/some-future-provider", "/api/ingest/composiox", "/api/telegramx", "/api/slack", "/api/slack/other", "/api/slack-connect", "/api/developers/keys", "/api/rules", "/api", "/apix/v1", "/kit", "/sandbox", "/API/health"]) {
      expect(classifyPath(path), path).not.toBe("exempt");
    }
    for (const path of ["/loginx", "/login/x", "/api/auth/devx", "/api/auth/dev/x", "/api/auth/sessions"]) expect(classifyPath(path), path).toBe("protected");
    expect(classifyPath("/login/")).toBe("public");
  });
});

describe("cross-site requests", () => {
  const request = (method: string, headers: Record<string, string>) => ({ method, headers: new Headers({ host: "app.test", ...headers }) });

  it("lets same-origin changes through and refuses everything else", () => {
    const allowed: Record<string, string>[] = [
      { origin: "http://app.test" },
      { origin: "https://app.test" },
      { "sec-fetch-site": "same-origin" },
      { "sec-fetch-site": "same-origin", origin: "https://app.test" },
    ];
    for (const headers of allowed) for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(crossSiteProblem(request(method, headers), {}), JSON.stringify(headers)).toBeNull();

    const refused: Record<string, string>[] = [
      { origin: "https://evil.test" },
      { origin: "https://app.test.evil.test" },
      { origin: "https://evil.test/app.test" },
      { origin: "null" },
      { origin: "app.test" },
      { origin: "ftp://app.test" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" }, // a sibling subdomain is not this site
      { "sec-fetch-site": "none" },
      { "sec-fetch-site": "cross-site", origin: "http://app.test" },
      { "sec-fetch-site": "same-origin", origin: "https://evil.test" },
      {}, // says nothing about where it came from
    ];
    for (const headers of refused) for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(crossSiteProblem(request(method, headers), {}), JSON.stringify(headers)).toBeTruthy();
  });

  it("never blocks reads, and accepts the configured public address behind a reverse proxy", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(crossSiteProblem(request(method, { origin: "https://evil.test", "sec-fetch-site": "cross-site" }), {})).toBeNull();
    const behindProxy = { method: "POST", headers: new Headers({ host: "internal:3000", origin: "https://mail.example.com" }) };
    expect(crossSiteProblem(behindProxy, {})).toBeTruthy();
    expect(crossSiteProblem(behindProxy, { APP_URL: "https://mail.example.com/" })).toBeNull();
    expect(crossSiteProblem({ method: "POST", headers: new Headers({ host: "internal:3000", origin: "https://evil.test" }) }, { APP_URL: "https://mail.example.com" })).toBeTruthy();
  });

  it("refuses a cross-site change with 403 before the handler runs, even with a valid session", async () => {
    const crossSite: Record<string, string>[] = [{ origin: "https://evil.test" }, { "sec-fetch-site": "cross-site" }, { origin: "null" }];
    for (const headers of crossSite) {
      const result = await callThroughProxy(createRule, { path: "/api/rules", body: VALID_RULE, sameSite: false, headers });
      expect(result.status).toBe(403);
      expect(result.json.error).toMatch(/another site/);
    }
    expect((await callThroughProxy(createRule, { path: "/api/rules", body: VALID_RULE, sameSite: false })).status).toBe(403);
    expect(await db.query("select 1 from rules")).toHaveLength(0);
    // Sign-in itself is covered too (no signing someone in from another site), as are form posts to pages.
    expect((await callProxy({ path: "/api/auth/dev", as: "nobody", body: { email: "x@y.test" }, sameSite: false, headers: { origin: "https://evil.test" } })).status).toBe(403);
    expect((await callProxy({ path: "/settings", method: "POST", sameSite: false, headers: { origin: "https://evil.test" } })).status).toBe(403);
    // The same request from this site goes through.
    expect((await callThroughProxy(createRule, { path: "/api/rules", body: VALID_RULE })).status).toBe(200);
  });
});

describe("where to go after signing in", () => {
  it("keeps same-site paths and turns anything else into the home screen", () => {
    for (const path of ["/rules", "/rules/abc?tab=2#top", "/accounts/sessions", "/"]) expect(safeNextPath(path)).toBe(path);
    const unsafe = [
      "https://evil.test/", "http://evil.test", "//evil.test", "//evil.test/path", "/\\evil.test", "\\\\evil.test", "/\\/evil.test", "///evil.test",
      "javascript:alert(1)", "data:text/html,x", "evil.test", "rules", " /rules", "/rules\n//evil.test", "/\t/evil.test", "/%09/evil.test/..//evil.test\\", "",
      "/api/account/delete", "/api", "/login", "/login?next=/rules", "/_next/static/x.js", "x".repeat(3000),
    ];
    for (const value of unsafe) {
      const result = safeNextPath(value);
      expect(result.startsWith("/") && !result.startsWith("//") && !result.includes("\\"), JSON.stringify(value)).toBe(true);
      expect(new URL(result, "http://app.test").origin, JSON.stringify(value)).toBe("http://app.test");
    }
    for (const value of unsafe.filter((entry) => !entry.startsWith("/%09"))) expect(safeNextPath(value), JSON.stringify(value)).toBe("/");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
    expect(loginPath("/rules?x=1")).toBe("/login?next=%2Frules%3Fx%3D1");
    expect(loginPath("//evil.test")).toBe("/login");
  });
});

describe("pages that exist only under a condition", () => {
  const isNotFound = (result: { status: number; headers: Headers }) => result.status === 404 && result.headers.get("x-middleware-rewrite")?.includes("/_not-found/") === true;

  it("/kit is a real 404 in production unless ENABLE_KIT=1", async () => {
    expect((await callProxy({ path: "/kit" })).passed).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    // The cookie has another name in production; what matters here is the answer before any session check.
    expect(isNotFound(await callProxy({ path: "/kit", as: "nobody" }))).toBe(true);
    expect(isNotFound(await callProxy({ path: "/kit/anything", as: "nobody" }))).toBe(true);
    vi.stubEnv("ENABLE_KIT", "1");
    const allowed = await callProxy({ path: "/kit", as: "nobody" });
    expect(allowed.status).toBe(307); // not a 404 any more: an ordinary page that needs sign-in
  });

  it("/sandbox is a real 404 unless the selected mailbox is a sandbox", async () => {
    expect((await callProxy({ path: "/sandbox" })).passed).toBe(true);
    await reset(db, "composio");
    expect(isNotFound(await callProxy({ path: "/sandbox" }))).toBe(true);
    expect(isNotFound(await callProxy({ path: "/sandbox/x" }))).toBe(true);
    // The other person's mailbox is a sandbox, so for them the page exists.
    expect((await callProxy({ path: "/sandbox", as: "other" })).passed).toBe(true);
    expect((await callProxy({ path: "/rules" })).passed).toBe(true);
  });
});

describe("every API route is guarded", () => {
  const apiDir = fileURLToPath(new URL("../app/api", import.meta.url));
  function* routeFiles(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) yield* routeFiles(path);
      else if (name === "route.ts" || name === "route.tsx") yield path;
    }
  }
  /** app/api/rules/[id]/route.ts -> /api/rules/some-id */
  const urlOf = (file: string) => `/api/${relative(apiDir, file).split(sep).slice(0, -1).map((part) => (part.startsWith("[") ? "some-id" : part)).join("/")}`;
  const routes = [...routeFiles(apiDir)].map((file) => ({ file, url: urlOf(file), source: readFileSync(file, "utf8") }));
  const matcher = new RegExp(`^${config.matcher[0]}$`);

  it("finds the routes", () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(routes.map((route) => route.url)).toEqual(expect.arrayContaining(["/api/rules", "/api/rules/some-id", "/api/health", "/api/ingest/sandbox"]));
  });

  it("runs the proxy on every route address", () => {
    for (const route of routes) expect(matcher.test(route.url), route.url).toBe(true);
    // Not skipped by file extension either.
    for (const url of ["/api/rules/x.js", "/api/senders/logo.png", "/api/account/export.json", "/favicon.ico"]) expect(matcher.test(url), url).toBe(true);
  });

  it("requires a session for every route outside the exempt paths, in the proxy and again in the route", async () => {
    const unguarded: string[] = [];
    const signedOutWorks: string[] = [];
    for (const route of routes) {
      const kind = classifyPath(route.url);
      if (kind === "exempt") continue;
      if (kind === "public") {
        signedOutWorks.push(route.url);
        continue;
      }
      // Covered by the interception layer: signed out, every method is refused there.
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        const result = await callProxy({ path: route.url, method, as: "nobody" });
        if (result.passed || result.status !== 401) unguarded.push(`${method} ${route.url}: the proxy answered ${result.status}`);
      }
      // And the route checks for itself, so it does not rely on the proxy alone. requirePerson (lib/security/person.ts) calls
      // devAccessDenied() and then asks who is signed in; security-two-step.test.ts calls every handler signed out.
      if (!/\b(devAccessDenied|requireAccount|requireSession|currentSession|currentAccount|requirePerson|requirePersonWithMailbox)\(/.test(route.source)) unguarded.push(`${route.url}: neither calls devAccessDenied() nor asks who is signed in`);
    }
    expect(unguarded).toEqual([]);
    // The only routes that work signed out are the sign-in endpoints, exactly as listed.
    expect(signedOutWorks.sort()).toEqual([...PUBLIC_API_ROUTES].sort());
  });

  it("exempts only what the contracts name", () => {
    const exempt = routes.filter((route) => classifyPath(route.url) === "exempt").map((route) => route.url);
    for (const url of exempt) expect(url === "/api/health" || url.startsWith("/api/v1/") || url === "/api/v1" || url === "/api/ingest/composio" || url === "/api/mcp" || url === "/api/billing/webhook" || url === "/api/slack/events" || url === "/api/slack/actions" || url.startsWith("/api/telegram/") || url === "/api/teams/heard" || url === "/api/teams/notify", url).toBe(true);
    expect(exempt).toEqual(expect.arrayContaining(["/api/health", "/api/ingest/composio", "/api/billing/webhook"]));
    expect(exempt).not.toContain("/api/ingest/sandbox");
  });

  it("every exempt route proves its caller some other way", () => {
    const open = ["/api/health", "/api/v1/openapi.json"]; // no account's data in either
    const unproven: string[] = [];
    for (const route of routes.filter((entry) => classifyPath(entry.url) === "exempt" && !open.includes(entry.url))) {
      const proof = route.url.startsWith("/api/v1/") ? /\bendpoint\(/ : /\bverify[A-Z]\w*\(|\btimingSafeEqual\(/;
      if (!proof.test(route.source)) unproven.push(`${route.url}: no API key, signature or secret check`);
      // The signed-in session must never be what lets such a route in: it has no cross-site protection.
      if (/@\/lib\/(account|auth\/)/.test(route.source)) unproven.push(`${route.url}: uses the browser session on a path without cross-site protection`);
    }
    expect(unproven).toEqual([]);
  });
});
