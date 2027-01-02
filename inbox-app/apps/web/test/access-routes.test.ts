import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_POLICY, may, NEEDS, ROLES } from "@app/core";
import { type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { classifyRequest, ROUTES, ruleTouched } from "@/lib/auth/access";
import { classifyPath, isStateChanging, PUBLIC_API_ROUTES } from "@/lib/auth/policy";
import { ACCOUNT, callProxy, OTHER_USER, reset, setupDb } from "./helpers";

/**
 * Roles are enforced by address. These tests read the route files themselves,
 * so a route written by someone who has never heard of roles is covered, and
 * one that nobody has classified fails here.
 */

const apiDir = fileURLToPath(new URL("../app/api", import.meta.url));
function* routeFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* routeFiles(path);
    else if (/^route\.tsx?$/.test(name)) yield path;
  }
}
type Handler = { method: string; url: string; pattern: string; source: string };
const handlers: Handler[] = [...routeFiles(apiDir)].flatMap((file) => {
  const parts = relative(apiDir, file).split(sep).slice(0, -1);
  const source = readFileSync(file, "utf8");
  // The text of each exported handler, up to the next one.
  return source.split(/(?=export (?:async function|function|const) (?:GET|POST|PUT|PATCH|DELETE)\b)/).slice(1).map((text) => ({
    method: /(GET|POST|PUT|PATCH|DELETE)/.exec(text)![1]!, source: text,
    url: `/api/${parts.map((part) => (part.startsWith("[") ? "some-id" : part)).join("/")}`,
    pattern: `/api/${parts.map((part) => (part.startsWith("[...") ? "**" : part.startsWith("[") ? "*" : part)).join("/")}`,
  }));
});
const guarded = handlers.filter((handler) => classifyPath(handler.url) === "protected");

/** A GET handler that calls something that sounds like a change has to be classified by a person too. */
const SOUNDS_LIKE_A_CHANGE = /\b(enqueue|approve[A-Z]\w*|reject[A-Z]\w*|request[A-Z]\w*|delete[A-Z]\w*|remove[A-Z]\w*|update[A-Z]\w*|upsert\w*|save[A-Z]\w*)\(|\b(insert into|delete from)\b|\bupdate \w+ set\b/i;

/** What to paste into ROUTES for a route that is missing there. */
export function unclassified(list: Pick<Handler, "method" | "url" | "pattern" | "source">[]): string[] {
  return list
    .filter((handler) => (isStateChanging(handler.method) || SOUNDS_LIKE_A_CHANGE.test(handler.source)) && !classifyRequest(handler.method, handler.url).listed)
    .map((handler) => `on("${handler.method}", "${handler.pattern}", "act"),   // or: send, approve, rules, replies, mailbox, team, owner, read`);
}

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const joinAs = (role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
const lookAtShared = () => db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);

describe("every route is classified", () => {
  it("finds the handlers", () => {
    expect(guarded.length).toBeGreaterThan(180);
    expect(guarded.map((handler) => `${handler.method} ${handler.pattern}`)).toEqual(expect.arrayContaining(["POST /api/rules", "DELETE /api/rules/*", "PATCH /api/team/members/*"]));
  });

  it("in lib/auth/access.ts: add the line this prints for each new route that changes something", () => {
    expect(unclassified(guarded)).toEqual([]);
  });

  it("and the check above does catch a new route", () => {
    const made = (method: string, source = "") => ({ method, url: "/api/brand-new/some-id", pattern: "/api/brand-new/*", source });
    expect(unclassified([made("POST"), made("DELETE"), made("GET")])).toHaveLength(2);
    expect(unclassified([made("GET", "await requestMailboxOps(db, {})")])[0]).toContain('on("GET", "/api/brand-new/*"');
  });

  it("has no line that fits nothing", () => {
    const used = new Set(handlers.map((handler) => classifyLine(handler)));
    expect(ROUTES.filter((entry) => !used.has(entry)).map((entry) => `${entry.methods} ${entry.path}`)).toEqual([]);
  });
});

/** The line that decided about a handler: the first one whose removal changes the answer is found by asking with the list cut short. */
function classifyLine(handler: Handler) {
  for (const entry of ROUTES) {
    const want = entry.path.split("/");
    const have = handler.url.split("/");
    const methods = entry.methods === "ANY" || entry.methods === handler.method || (entry.methods === "WRITE" && isStateChanging(handler.method));
    const deep = want.at(-1) === "**";
    if (methods && (deep ? want.length - 1 <= have.length : want.length === have.length) && want.every((part, index) => part === "**" || part === "*" || part === have[index])) return entry;
  }
  return null;
}

describe("a route nobody classified is still safe", () => {
  it("changes need at least a member; only looking is open to a viewer", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post", "PROPFIND"]) expect(classifyRequest(method, "/api/brand-new/x"), method).toMatchObject({ need: "act", listed: false });
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(classifyRequest(method, "/api/brand-new/x").need).toBe("read");
    // A form posted to a page (a server action) is a change as well.
    expect(classifyRequest("POST", "/settings").need).toBe("act");
  });

  it("through the proxy: a viewer is refused, a member is let through", async () => {
    await lookAtShared();
    await joinAs("viewer");
    const refused = await callProxy({ path: "/api/brand-new/x", method: "POST", as: "other" });
    expect([refused.status, refused.passed]).toEqual([403, false]);
    expect(refused.json.error).toMatch(/Viewers can look/);
    expect((await callProxy({ path: "/api/brand-new/x", as: "other" })).passed).toBe(true);
    await joinAs("member");
    expect((await callProxy({ path: "/api/brand-new/x", method: "POST", as: "other" })).passed).toBe(true);
  });
});

describe("another spelling of an address is the same address", () => {
  it("closing slashes and percent-encoding do not change what it needs", () => {
    for (const path of ["/api/account/delete", "/api/account/delete/", "/api/account/%64elete", "/api/%61ccount/delet%65//", "/api/account/d%65lete/"]) expect(classifyRequest("POST", path), path).toMatchObject({ need: "owner", listed: true });
    expect(classifyRequest("POST", "/api/rules/%E0%A4%A").need).toBe("rules"); // malformed: not an error
    expect(classifyRequest("DELETE", "/api/accounts/acct%5F1")).toMatchObject({ need: "owner", mailboxInPath: "acct_1" });
    expect(ruleTouched("DELETE", "/api/rules/rule%5F1")).toBe("rule_1");
    expect(ruleTouched("POST", "/api/v1/rules/reorder")).toBe("all");
    expect(ruleTouched("GET", "/api/rules/rule_1")).toBeNull();
    expect(ruleTouched("POST", "/api/rules")).toBeNull();
  });
});

describe("the whole surface, role by role, through the proxy", () => {
  it("a viewer cannot reach a single handler that changes the mailbox, the app or the team", async () => {
    await joinAs("viewer");
    await lookAtShared();
    const reached: string[] = [];
    const refused: string[] = [];
    for (const handler of guarded.filter((entry) => isStateChanging(entry.method))) {
      const result = await callProxy({ path: handler.url, method: handler.method, as: "other" });
      (result.passed ? reached : refused).push(`${handler.method} ${handler.pattern}`);
    }
    // Exactly these: about the person, or a look sent as a POST.
    expect(reached.sort()).toEqual([
      "DELETE /api/accounts/*", // of a mailbox they are not in: the route answers "not found"
      "DELETE /api/auth/sessions", "DELETE /api/auth/sessions/*", "PATCH /api/accounts/*", "POST /api/accounts", "POST /api/accounts/*/check", "POST /api/accounts/connect/composio", "POST /api/accounts/select",
      "POST /api/activity/live", "POST /api/team/invitations/accept", "POST /api/team/leave", "POST /api/team/mentions/seen",
      // Their own sign-in, export and account. The two that name a key or a connection check the role in the route.
      ...["DELETE apps/*", "DELETE keys/*", "DELETE two-step", "POST two-step", "POST recovery-codes", "POST confirm", "POST sign-ins/*", "POST export", "POST closure"].map((line) => line.replace(" ", " /api/security/")),
      // The company and its plan: the role in the company counts there, and each route checks it (company.test.ts, billing.test.ts).
      ...["cancel", "change", "checkout", "discount", "portal", "refresh", "resume"].map((what) => `POST /api/billing/${what}`),
      "POST /api/company", "POST /api/company/invitations/accept", "PATCH /api/company/*", "PATCH /api/company/*/people/*", "DELETE /api/company/*/people/*", "DELETE /api/company/*/invitations/*",
      ...["invitations", "leave", "select", "transfer"].map((what) => `POST /api/company/*/${what}`),
      "DELETE /api/phone", // notifications on their own device
      "PUT /api/mail/preferences", // how this person reads mail, their own row
    ].sort());
    expect(refused.length).toBeGreaterThan(110);
    // In the mailbox they do share, the two that name a mailbox are refused.
    for (const [method, path] of [["DELETE", `/api/accounts/${ACCOUNT}`], ["POST", `/api/accounts/${ACCOUNT}/check`]] as const) expect((await callProxy({ path, method, as: "other" })).status, path).toBe(403);
    expect((await callProxy({ path: "/api/account/export", as: "other" })).status).toBe(403);
  });

  it("each role reaches exactly what core says it may, on every handler", async () => {
    await lookAtShared();
    for (const role of ["viewer", "member", "admin"]) {
      await joinAs(role);
      const wrong: string[] = [];
      for (const handler of guarded) {
        const { need, mailboxInPath } = classifyRequest(handler.method, handler.url);
        const expected = need === "self" || mailboxInPath !== null || may({ role }, need);
        const { passed } = await callProxy({ path: handler.url, method: handler.method, as: "other" });
        if (passed !== expected) wrong.push(`${role}: ${handler.method} ${handler.url} (${need}): ${passed ? "let through" : "refused"}`);
      }
      expect(wrong).toEqual([]);
    }
  });

  it("the owner is refused nowhere, so a mailbox with one person feels as before", async () => {
    const refused: string[] = [];
    for (const handler of guarded) if ((await callProxy({ path: handler.url, method: handler.method })).status === 403) refused.push(`${handler.method} ${handler.url}`);
    expect(refused).toEqual([]);
  });
});

describe("the one place that turns a role into a yes or no", () => {
  it("is monotonic: a stronger role may do everything a weaker one may", () => {
    for (const need of NEEDS) for (let index = 1; index < ROLES.length; index++) if (may({ role: ROLES[index - 1]! }, need)) expect(may({ role: ROLES[index]! }, need), `${ROLES[index]} ${need}`).toBe(true);
  });
  it("gives a viewer nothing but reading, whatever the settings say", () => {
    for (const send of ["member", "admin"] as const) for (const need of NEEDS) expect(may({ role: "viewer", policy: { ...DEFAULT_POLICY, send } }, need), need).toBe(need === "read");
    expect(may({ role: "viewer", policy: { send: "viewer", rules: "viewer", replies: "viewer" } as never }, "send")).toBe(false);
  });
  it("says no to an unknown role, an unknown need and to nobody", () => {
    for (const role of ["", "Owner", "superuser", "__proto__", "constructor"]) for (const need of NEEDS) expect(may({ role }, need)).toBe(false);
    expect(may({ role: "owner" }, "everything" as never)).toBe(false);
    expect(may(null, "read")).toBe(false);
  });
  it("lists every public route as public, so none of them depends on a role", () => {
    for (const path of PUBLIC_API_ROUTES) expect(classifyPath(path)).toBe("public");
  });
});
