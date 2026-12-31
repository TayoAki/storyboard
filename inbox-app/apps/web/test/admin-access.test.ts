import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createSession, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as views from "@/app/api/admin/views/route";
import * as sample from "@/app/api/admin/sample/route";
import { NAV } from "@/lib/nav";
import { ACCOUNT, call, callProxy, callThroughProxy, OTHER_USER, OWNER, reset, setupDb, USER } from "./helpers";

/** The operator's area exists for the people named in ADMIN_EMAILS. For everyone else, every step answers what an address that does not exist answers. */
const root = fileURLToPath(new URL("..", import.meta.url));
function* files(dir: string, name: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* files(path, name);
    else if (entry === name) yield path;
  }
}
const pageFiles = [...files(join(root, "app/admin"), "page.tsx")];
const routeFiles = [...files(join(root, "app/api/admin"), "route.ts")];
const address = (path: string) => `/${relative(join(root, "app"), path).split("/").slice(0, -1).map((part) => (part.startsWith("[") ? "some-id" : part)).join("/")}`;
const requests = [
  ...pageFiles.map((path) => ({ path: address(path), method: "GET" })),
  ...routeFiles.flatMap((path) => [...readFileSync(path, "utf8").matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)/g)].map((match) => ({ path: address(path), method: match[1]! }))),
];

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); vi.stubEnv("ADMIN_EMAILS", OWNER); });
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const googleSession = async (userId: string) => ({ token: (await createSession(db, { userId, method: "google" as never, userAgent: "vitest" })).token });
const identity = (userId: string, email: string) => db.query("insert into user_identities (provider, subject, user_id, email) values ('google', $1, $2, $3)", [`sub_${userId}`, userId, email]);

describe("the proxy", () => {
  it("lets an operator through to every page and route, with or without a mailbox, whatever their role", async () => {
    expect(requests.length).toBeGreaterThan(35);
    for (const { path, method } of requests) expect((await callProxy({ path, method })).passed, `${method} ${path}`).toBe(true);
    await db.query("update mailbox_members set role = 'viewer' where user_id = $1", [USER]);
    expect((await callProxy({ path: "/api/admin/views", method: "POST" })).passed).toBe(true);
    await db.query("delete from mail_accounts where user_id = $1", [USER]);
    expect((await callProxy({ path: "/admin" })).passed).toBe(true);
  });

  it("gives everyone else, for every page and route, exactly what an address that does not exist gives", async () => {
    // What the server does with an address nobody has: the proxy lets it through and the framework answers 404 with the same screen.
    const outcome = async (path: string, method: string, as: any) => {
      const result = await callProxy({ path, method, as });
      const missing = result.passed || (result.status === 404 && new URL(result.headers.get("x-middleware-rewrite")!).pathname === "/_not-found/gated");
      return missing ? "404" : `${result.status} ${(result.headers.get("location") ?? "").replaceAll(encodeURIComponent(path), "<path>").replaceAll(path, "<path>")} ${result.text}`;
    };
    const check = async (as: any, who: string, expected?: string) => {
      for (const { path, method } of requests) {
        const fake = path.startsWith("/api/") ? "/api/no-such-thing" : "/no-such-thing";
        const real = await outcome(path, method, as);
        expect(real, `${who}: ${method} ${path}`).toBe(await outcome(fake, method, as));
        if (expected) expect(real).toBe(expected);
      }
      expect((await callProxy({ path: "/admin", as })).passed, who).toBe(false);
    };
    await check("other", "another customer", "404");
    for (const role of ["viewer", "member", "admin"]) {
      await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
      await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
      await check("other", role);
    }
    await db.query("delete from mailbox_members where user_id = $1", [OTHER_USER]);
    await db.query("delete from mail_accounts where user_id = $1", [OTHER_USER]);
    await check("other", "someone without a mailbox");
    await check("nobody", "signed out");
    vi.stubEnv("ADMIN_EMAILS", "");
    await check("web", "the owner when nobody is listed", "404");
  });

  it("knows other spellings of the address, and a page that is not there says 404 to an operator as well", async () => {
    for (const path of ["/admin/", "/%61dmin", "/admin/queue/", "/ADMIN", "/admin/no-such-page"]) {
      const result = await callProxy({ path, as: "other" });
      expect([result.passed, result.status], path).toEqual([false, 404]);
    }
  });

  it("asks again on every request: the list, the session and the verified address", async () => {
    const reach = async (as?: any) => (await callProxy({ path: "/admin", as })).passed;
    expect(await reach()).toBe(true);
    vi.stubEnv("ADMIN_EMAILS", "someone@else.test");
    expect(await reach()).toBe(false);
    vi.stubEnv("ADMIN_EMAILS", OWNER);
    expect(await reach()).toBe(true);
    await db.query("update users set email = 'renamed@mycompany.test' where id = $1", [USER]);
    expect(await reach()).toBe(false);
    await db.query("update users set email = $2 where id = $1", [USER, OWNER]);
    await db.query("delete from sessions where user_id = $1", [USER]);
    expect(await reach()).toBe(false);
  });

  it("in production only an address Google verified counts, never the development sign-in", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    const { sessionCookieName } = await import("@/lib/auth/policy");
    const reach = async (token: string) => (await callProxy({ path: "/admin", as: { token }, headers: { cookie: `${sessionCookieName()}=${token}` } })).passed;
    const dev = (await createSession(db, { userId: USER, method: "dev", userAgent: "vitest" })).token;
    const google = (await googleSession(USER)).token;
    expect(await reach(dev)).toBe(false);
    expect(await reach(google), "no verified address yet").toBe(false);
    await identity(USER, "another@address.test");
    expect(await reach(google), "verified another address").toBe(false);
    await db.query("update user_identities set email = $1", [OWNER]);
    expect(await reach(google)).toBe(true);
    expect(await reach(dev), "same person, signed in the development way").toBe(false);
    // Someone whose account merely carries the operator's address, without having proved it.
    await db.query("delete from user_identities");
    expect(await reach(google)).toBe(false);
  });

  it("an API key is not a way in", async () => {
    const headers = { authorization: `Bearer ${"ik"}_${"a".repeat(40)}` };
    for (const path of ["/admin", "/api/admin/log/export"]) {
      const result = await callProxy({ path, as: "nobody", headers });
      expect([result.passed, result.status]).toEqual([false, path.startsWith("/api") ? 401 : 307]);
    }
    // Nothing under the API-key address leads here.
    for (const path of files(join(root, "app/api/v1"), "route.ts")) expect(readFileSync(path, "utf8"), path).not.toMatch(/admin\//i);
  });

  it("a request from another site is refused before anything else", async () => {
    expect((await callProxy({ path: "/api/admin/sample", method: "POST", headers: { origin: "https://evil.test" } })).status).toBe(403);
  });
});

describe("behind the proxy", () => {
  it("every page and every handler checks again by itself, first", () => {
    for (const path of pageFiles) {
      const source = readFileSync(path, "utf8");
      const body = source.slice(source.indexOf("export default async function"));
      expect(body.slice(body.indexOf("{\n") + 2).trim(), path).toMatch(/^(const operator = )?await requireOperator\(\);/);
      expect(source, path).toContain('export const dynamic = "force-dynamic"');
      expect(source, path).not.toContain("generateMetadata"); // would run beside the check, not after it
    }
    for (const path of routeFiles) {
      for (const handler of readFileSync(path, "utf8").split(/(?=export async function )/).slice(1)) {
        expect(handler, path).toMatch(/devAccessDenied\(\)/);
        expect(handler, path).toMatch(/return asOperator\(|const operator = await currentOperator\(\);\s+if \(!operator\) return/);
      }
    }
  });
  it("a handler or page reached without the proxy still answers 'not found'", async () => {
    for (const as of ["other", "web"] as const) {
      if (as === "web") vi.stubEnv("ADMIN_EMAILS", "");
      const result = await call(views.POST, { as, body: { kind: "mailbox", id: ACCOUNT, reason: "Just looking" } });
      expect([result.status, result.text]).toEqual([404, ""]);
    }
    const { default: Page } = await import("@/app/admin/page");
    const { runAs } = await import("@/lib/auth/context");
    const { tokenFor } = await import("./helpers");
    await expect(runAs(tokenFor("other"), () => Page(), "read")).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    expect(await db.query("select 1 from admin_log where operator_id = $1", [OTHER_USER])).toEqual([]);
  });
  it("the menu, the search box and the help never mention it", () => {
    expect(NAV.filter((item: { href: string }) => item.href.startsWith("/admin"))).toEqual([]);
    for (const dir of ["content", "app/(site)", "lib/site"]) for (const path of [...files(join(root, dir), "page.tsx"), ...readdirSync(join(root, dir)).filter((name) => /\.tsx?$/.test(name)).map((name) => join(root, dir, name))]) expect(readFileSync(path, "utf8"), path).not.toMatch(/["'`]\/admin\b/);
  });
  it("sample data is not offered in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await call(sample.POST, { method: "POST" })).status).toBe(404);
  });
  it("works end to end for an operator", async () => {
    expect((await callThroughProxy(views.POST, { path: "/api/admin/views", body: { kind: "mailbox", id: ACCOUNT, reason: "Support request 12" } })).status).toBe(200);
  });
});
