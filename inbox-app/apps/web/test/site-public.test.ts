import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { helpVoteSummary, HELP_VOTES_PER_DAY, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as feedback } from "@/app/api/help/feedback/route";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { USE_CASES } from "@/content/use-cases";
import { classifyPath, isSitePath } from "@/lib/auth/policy";
import { contactEmail, pageMeta, sitePlans } from "@/lib/site/config";
import { SITE_FRAME_HEADER } from "@/lib/site/frame";
import { serviceState } from "@/lib/site/status";
import { ACCOUNT, callProxy, callThroughProxy, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); await db.query("delete from help_votes"); });
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const appDir = fileURLToPath(new URL("../app", import.meta.url));
function* files(dir: string, wanted: RegExp): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path, wanted);
    else if (wanted.test(name)) yield path;
  }
}
/** app/(site)/help/[slug]/page.tsx -> /help/some-id */
const addressOf = (file: string) =>
  `/${relative(appDir, file).split(sep).slice(0, -1).filter((part) => !/^\(.*\)$/.test(part)).map((part) => (part.startsWith("[") ? "some-id" : part)).join("/")}`;
const pages = [...files(appDir, /^page\.tsx$/)].map((file) => ({ address: addressOf(file), site: relative(appDir, file).startsWith(`(site)${sep}`) }));
/** The framework passes request headers on through these response headers. */
const frameOf = (headers: Headers) => headers.get(`x-middleware-request-${SITE_FRAME_HEADER}`);

describe("what a visitor who is not signed in can open", () => {
  it("finds the pages of the site and of the app", () => {
    expect(pages.filter((page) => page.site).length).toBeGreaterThan(25);
    expect(pages.filter((page) => !page.site).length).toBeGreaterThan(75);
  });

  it("is every page in app/(site), and the sign-in screen: every other page asks for sign-in", async () => {
    const open: string[] = [];
    for (const page of pages) {
      const answer = await callProxy({ path: page.address, as: "nobody" });
      // "some-id" is not an article, so the site answers 404 for it rather than asking for sign-in.
      if (answer.passed || (answer.status === 404 && frameOf(answer.headers) === "site")) open.push(page.address);
      else if (page.address !== "/") expect(answer.headers.get("location"), page.address).toContain("/login");
    }
    // Public booking pages (app/book) belong to the calendar and are checked by its own tests.
    expect(open.filter((address) => !address.startsWith("/book/")).sort()).toEqual([...pages.filter((page) => page.site).map((page) => page.address), "/login", "/security/verify", "/security/closing"].sort());
  });

  it("does not reach further through odd spellings of a public address", () => {
    for (const path of ["/homes", "/home/x", "/Help", "/helpers", "/help-me", "/featuresx", "/pricing/x", "/status/x", "/privacy/export", "/security/keys", "/robots.txt/x", "/api/help", "/api/help/feedback/x", "/api/help/votes", "/api/status", "/settings", "/rules", "//help", "/%68elp"]) {
      expect(classifyPath(path), path).toBe("protected");
    }
    expect(isSitePath("/help/")).toBe(true);
    expect(isSitePath("/")).toBe(false);
  });

  it("answers a real 404 for an article that does not exist, and serves those that do", async () => {
    for (const path of ["/help/nope", "/help/topics/nope", "/help/topics", "/features/nope", "/use-cases/nope", "/help/conditions/x"]) expect((await callProxy({ path, as: "nobody" })).status, path).toBe(404);
    for (const path of ["/help/conditions", "/help/", "/help/topics/rules", "/help/search?q=x", "/features/rules", `/use-cases/${USE_CASES[0]!.slug}`]) expect((await callProxy({ path, as: "nobody" })).passed, path).toBe(true);
  });

  it("the site frame is chosen by the proxy, never by the visitor", async () => {
    const forged = { [SITE_FRAME_HEADER]: "site" };
    expect(frameOf((await callProxy({ path: "/rules", headers: forged })).headers)).toBeNull();
    expect(frameOf((await callProxy({ path: "/login", as: "nobody", headers: forged })).headers)).toBeNull();
    expect(frameOf((await callProxy({ path: "/pricing", as: "nobody" })).headers)).toBe("site");
    // Someone signed in may read the site too, in its own frame.
    expect(frameOf((await callProxy({ path: "/help" })).headers)).toBe("site");
  });
});

describe("the front door", () => {
  const rewrite = (headers: Headers) => headers.get("x-middleware-rewrite");
  it("shows the site to a visitor and the activity list to someone signed in", async () => {
    const visitor = await callProxy({ path: "/", as: "nobody" });
    expect(visitor.status).toBe(200);
    expect(rewrite(visitor.headers)).toBe("http://test.local/home");
    expect(frameOf(visitor.headers)).toBe("site");
    expect(visitor.headers.getSetCookie()).toEqual([]);

    const owner = await callProxy({ path: "/" });
    expect(owner.passed).toBe(true);
    expect(rewrite(owner.headers)).toBeNull();
    expect(frameOf(owner.headers)).toBeNull();
  });

  it("keeps a link into the activity list: sign in, then the list", async () => {
    expect((await callProxy({ path: "/?status=failed", as: "nobody" })).headers.get("location")).toBe("http://test.local/login?next=%2F%3Fstatus%3Dfailed");
    expect(rewrite((await callProxy({ path: "/?ref=friend", as: "nobody" })).headers)).toBe("http://test.local/home");
  });

  it("clears a dead session cookie, and lets nobody post to it", async () => {
    const expired = await callProxy({ path: "/", as: { token: "invented" } });
    expect(rewrite(expired.headers)).toContain("/home");
    expect(expired.headers.getSetCookie().join()).toMatch(/inbox_session=;/);
    expect(rewrite((await callProxy({ path: "/", as: "nobody", method: "POST" })).headers)).toBeNull();
  });

  it("sets no cookie on any public page", async () => {
    for (const page of pages.filter((entry) => entry.site)) expect((await callProxy({ path: page.address, as: "nobody" })).headers.getSetCookie(), page.address).toEqual([]);
  });
});

describe("search engines", () => {
  it("are kept out of everything until the owner sets a public address", () => {
    vi.stubEnv("APP_URL", "");
    expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(sitemap()).toEqual([]);
    expect(pageMeta({ title: "x", description: "x", path: "/pricing" }).robots).toEqual({ index: false, follow: false });
  });

  it("then see public pages only, each of which exists", () => {
    vi.stubEnv("APP_URL", "https://inbox.example/some/path");
    const listed = sitemap().map((entry) => new URL(entry.url).pathname);
    expect(new Set(listed).size).toBe(listed.length);
    for (const path of listed) expect(path === "/" || isSitePath(path), path).toBe(true);
    for (const page of pages.filter((entry) => entry.site && !entry.address.includes("some-id"))) {
      const kept = !["/home", "/privacy", "/terms", "/help/search"].includes(page.address);
      expect(listed.includes(page.address), page.address).toBe(kept);
    }
    const rules = robots().rules as { allow: string[]; disallow: string };
    expect(rules.disallow).toBe("/");
    for (const path of rules.allow) expect(path === "/$" || path === "/_next/static/" || isSitePath(path), path).toBe(true);
    expect(pageMeta({ title: "x", description: "x", path: "/pricing" }).robots).toEqual({ index: true, follow: true });
    expect(pageMeta({ title: "x", description: "x", path: "/terms", index: false }).robots).toEqual({ index: false, follow: false });
  });
});

describe("was this helpful", () => {
  const ask = (body: unknown, as: "nobody" | "web" = "nobody", extra = {}) => callThroughProxy(feedback, { path: "/api/help/feedback", as, body, ...extra });
  it("counts answers without a trace of who gave them", async () => {
    expect((await ask({ article: "conditions", answer: "yes" })).status).toBe(200);
    expect((await ask({ article: "conditions", answer: "yes" }, "web")).status).toBe(200);
    expect((await ask({ article: "conditions", answer: "no" })).status).toBe(200);
    expect(await helpVoteSummary(db)).toEqual([{ article: "conditions", yes: 2, no: 1, unanswered: 0, unclear: 0, wrong: 0 }]);
    const columns = await db.query<{ column_name: string }>("select column_name from information_schema.columns where table_name = 'help_votes'");
    expect(columns.map((column) => column.column_name).sort()).toEqual(["answer", "article", "day", "votes"]);
  });

  it("refuses anything else", async () => {
    expect((await ask({ article: "conditions", answer: "maybe" })).status).toBe(400);
    expect((await ask({ article: "conditions", answer: "yes", comment: "hello" })).status).toBe(400);
    expect((await ask("text")).status).toBe(400);
    expect((await ask({ article: "made-up", answer: "yes" })).status).toBe(404);
    expect((await ask({ article: "conditions", answer: "yes" }, "nobody", { sameSite: false, headers: { origin: "https://evil.test" } })).status).toBe(403);
    expect(await helpVoteSummary(db)).toEqual([]);
  });

  it("stops counting at the daily limit", async () => {
    await db.query("insert into help_votes (article, answer, votes) values ('conditions', 'yes', $1)", [HELP_VOTES_PER_DAY]);
    expect((await ask({ article: "conditions", answer: "yes" })).status).toBe(200);
    expect((await helpVoteSummary(db))[0]!.yes).toBe(HELP_VOTES_PER_DAY);
  });
});

describe("status", () => {
  const job = (status: string, minutes: number) => db.query("insert into jobs (type, key, status, run_at, payload) values ('x', $1, $2, now() + make_interval(mins => $3::int), $4)", [`k${status}${minutes}`, status, minutes, JSON.stringify({ accountId: ACCOUNT })]);
  it("calls mail late only when due work is waiting, not work planned for later", async () => {
    expect(await serviceState(db)).toEqual({ database: true, mail: "idle", oldestSeconds: 0 });
    await job("queued", 600);
    await job("dead", -600);
    expect((await serviceState(db)).mail).toBe("idle");
    await job("running", 0);
    expect((await serviceState(db)).mail).toBe("working");
    await job("queued", -10);
    const late = await serviceState(db);
    expect(late.mail).toBe("late");
    expect(Math.round(late.oldestSeconds / 60)).toBe(10);
  });
  it("says so when the database does not answer", async () => {
    expect(await serviceState({ query: async () => { throw new Error("down"); } })).toEqual({ database: false, mail: "unknown", oldestSeconds: 0 });
  });
});

describe("what the owner can set", () => {
  it("shows a contact address only when it is one", () => {
    expect(contactEmail({})).toBeNull();
    expect(contactEmail({ SITE_CONTACT_EMAIL: "javascript:alert(1)" })).toBeNull();
    expect(contactEmail({ SITE_CONTACT_EMAIL: " hello@inbox.example " })).toBe("hello@inbox.example");
  });
  it("shows plans exactly as configured, and none when they cannot be read", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(sitePlans({})).toEqual([]);
    expect(sitePlans({ SITE_PLANS_JSON: "{oops" })).toEqual([]);
    expect(sitePlans({ SITE_PLANS_JSON: '[{"name":"Solo"}]' })).toEqual([]);
    expect(sitePlans({ SITE_PLANS_JSON: '[{"name":"Solo","price":"EUR 5","period":"a month"}]' })).toEqual([{ name: "Solo", price: "EUR 5", period: "a month", includes: [] }]);
  });
});

describe("links into the help centre from the app", () => {
  it("name an article that exists, once per screen", () => {
    const slugs = new Set(ARTICLES.map((article) => article.slug));
    let found = 0;
    for (const root of ["../app", "../components"]) {
      for (const file of files(fileURLToPath(new URL(root, import.meta.url)), /\.tsx$/)) {
        if (file.endsWith("HelpLink.tsx")) continue;
        const uses = [...readFileSync(file, "utf8").matchAll(/<HelpLink article="([^"]+)"/g)];
        for (const use of uses) expect(slugs.has(use[1]!), `${file}: ${use[1]}`).toBe(true);
        found += uses.length;
      }
    }
    expect(found).toBeGreaterThan(20);
  });
  it("has the addresses the pages are built from", () => {
    expect(new Set(ARTICLES.map((article) => article.slug)).size).toBe(ARTICLES.length);
    expect(new Set(USE_CASES.map((item) => item.slug)).size).toBe(USE_CASES.length);
    // Fixed routes under /help win over an article of the same name.
    for (const article of ARTICLES) expect(["search", "topics"]).not.toContain(article.slug);
    for (const topic of TOPICS) expect(ARTICLES.some((article) => article.topic === topic.id), topic.id).toBe(true);
  });
});
