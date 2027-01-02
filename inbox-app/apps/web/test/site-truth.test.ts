import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOKENS } from "@/components/site/CostEstimate";
import { MEASURED, RESULTS } from "@/content/accuracy";
import { RELEASES } from "@/content/changelog";
import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { USE_CASES } from "@/content/use-cases";
import { headingId, parseBody, plainText, type Inline } from "@/lib/site/markup";
import { FEATURES, FOOTER_GROUPS, HEADER_LINKS } from "@/lib/site/nav";
import { searchArticles } from "@/lib/site/search";

/** Keeps the public pages honest: figures equal the measured ones, links lead somewhere, and words in quotes are really on a screen. */
const web = fileURLToPath(new URL("..", import.meta.url));
const repo = join(web, "../..");
function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}
const isPublic = (path: string) => /\/\(site\)\/|\/components\/(site|help)\/|\/lib\/site\//.test(path);

/** Does an address lead to a page, following [param] folders? */
function pageExists(address: string): boolean {
  const path = address.split(/[?#]/)[0]!;
  if (path === "/") return true;
  const walk = (dir: string, parts: string[]): boolean => {
    if (parts.length === 0) return existsSync(join(dir, "page.tsx"));
    const [head, ...rest] = parts;
    const names = readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory());
    return (names.includes(head!) && walk(join(dir, head!), rest)) || names.some((name) => name.startsWith("[") && walk(join(dir, name), rest)) || names.some((name) => /^\(.*\)$/.test(name) && walk(join(dir, name), parts));
  };
  if (!walk(join(web, "app"), path.slice(1).split("/"))) return false;
  const [, section, slug] = path.split("/");
  if (section === "help" && slug === "topics") return TOPICS.some((topic) => path.endsWith(`/${topic.id}`));
  if (section === "help" && slug && slug !== "search") return ARTICLES.some((article) => article.slug === slug);
  if (section === "use-cases" && slug) return USE_CASES.some((item) => item.slug === slug);
  return true;
}
const linksIn = (body: string): Extract<Inline, { kind: "link" }>[] =>
  parseBody(body).flatMap((block) => (block.kind === "paragraph" ? block.content : block.kind === "list" ? block.items.flat() : [])).filter((part): part is Extract<Inline, { kind: "link" }> => part.kind === "link");

describe("links on the public site", () => {
  it("in articles, examples, lists and pages lead to a page that exists", () => {
    const links = [
      ...ARTICLES.flatMap((article) => [...linksIn(article.body).map((link) => link.href), ...article.screens.map((screen) => screen.href)]),
      ...USE_CASES.flatMap((item) => [...item.steps.flatMap((step) => (step.screen ? [step.screen.href] : [])), ...item.help.map((slug) => `/help/${slug}`)]),
      ...RELEASES.flatMap((release) => release.added.flatMap((item) => (item.href ? [item.href] : []))),
      ...HEADER_LINKS.map((link) => link.href), ...FOOTER_GROUPS.flatMap((group) => group.links.map((link) => link.href)), ...FEATURES.map((feature) => `/features/${feature.slug}`),
    ];
    for (const file of files(join(web, "app/(site)"))) {
      const source = readFileSync(file, "utf8");
      links.push(...[...source.matchAll(/href(?:=|: )"(\/[^"]*)"/g)].map((match) => match[1]!));
      for (const list of source.matchAll(/\n\s+help=\{(\[[^\]]*\])\}/g)) links.push(...(JSON.parse(list[1]!) as string[]).map((slug) => `/help/${slug}`));
    }
    expect(links.length).toBeGreaterThan(200);
    expect([...new Set(links)].filter((href) => !pageExists(href))).toEqual([]);
  });

  it("leaves no mark unread and gives every article a neighbour", () => {
    for (const article of ARTICLES) {
      expect(plainText(article.body), article.slug).not.toMatch(/\*\*|\]\(|^#/m);
      expect(article.related.length, article.slug).toBeGreaterThan(0);
      for (const slug of article.related) expect(slug !== article.slug && ARTICLES.some((entry) => entry.slug === slug), `${article.slug} -> ${slug}`).toBe(true);
      const headings = parseBody(article.body).flatMap((block) => (block.kind === "heading" ? [headingId(block.text)] : []));
      expect(new Set(headings).size, article.slug).toBe(headings.length);
      expect(headings.every(Boolean), article.slug).toBe(true);
    }
  });

  it("names no other host", () => {
    for (const root of ["app/(site)", "components/site", "components/help", "content", "lib/site"]) {
      for (const file of files(join(web, root))) {
        const hosts = [...readFileSync(file, "utf8").matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((match) => match[1]!);
        expect(hosts.filter((host) => host !== "www.w3.org" && !host.endsWith(".example")), file).toEqual([]);
      }
    }
  });
});

describe("words an article puts in quotes", () => {
  // Quoted on purpose without being on a screen: what a person might write, and words given as examples.
  const EXAMPLES = new Set(["Clients/{{the client’s company name}}", "sends", "Bill", "billing", "Rechnung", "invoice", "archive", "token", "always match", "never match", "Customers asking when their order arrives", "Star anything from my accountant", "Offer a call next week", "archive the newsletters", "tell Ana that Friday works", "yes 2"]);
  it("are on a real screen", () => {
    const source = [...files(join(web, "app")), ...files(join(web, "components")), ...files(join(web, "lib")), ...files(join(repo, "packages/core/src"))]
      .filter((path) => !isPublic(path)).map((path) => readFileSync(path, "utf8")).join("\n").replaceAll("&apos;", "'").replaceAll("’", "'");
    const missing: string[] = [];
    for (const article of ARTICLES) {
      for (const [, raw] of `${article.summary}\n${article.body}`.matchAll(/“([^”]+)”/g)) {
        const text = raw!.replace(/[.,?!]$/, "").replaceAll("’", "'");
        if (!EXAMPLES.has(raw!.replace(/[.,?!]$/, "")) && !source.includes(text)) missing.push(`${article.slug}: ${raw}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("figures", () => {
  const read = (suite: string) => JSON.parse(readFileSync(join(repo, `packages/evals/results/${suite}.openai-gpt-4o-mini.json`), "utf8"));
  it("on the accuracy page are the measured ones", () => {
    for (const row of RESULTS.flatMap((group) => group.rows)) {
      const result = read(row.file);
      const stat = result.metrics.headline.find((entry: { key: string }) => entry.key === row.key);
      expect({ k: row.k, n: row.n, lo: row.lo, hi: row.hi, good: row.good }, `${row.file}.${row.key}`).toEqual({ k: stat.rate.k, n: stat.rate.n, lo: stat.rate.lo, hi: stat.rate.hi, good: stat.good });
      expect(result.model).toBe(MEASURED.model);
      expect(new Date(result.finishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })).toBe(MEASURED.date);
    }
    expect(read("rules").total).toBe(MEASURED.emails);
  });

  it("behind the cost estimate are the measured averages", () => {
    const step = (suite: string, name: string) => {
      const use = read(suite).metrics.usage.perStep.find((entry: { step: string }) => entry.step === name);
      return { in: Math.round(use.tokensIn / use.calls), out: Math.round(use.tokensOut / use.calls) };
    };
    expect(TOKENS).toEqual({ sort: step("rules-ai", "classify"), reply: step("reply", "expectsReply"), draft: step("drafts", "draftReply") });
  });
});

describe("help search", () => {
  const top = (query: string) => searchArticles(ARTICLES, query).map((hit) => hit.article.slug);
  it("puts the right article near the top for questions people ask", () => {
    const asked: [string, string][] = [
      ["how do I undo", "activity-and-undo"], ["why was this archived?", "activity-and-undo"], ["unsubscribe", "unsubscribe-and-stop-senders"], ["block a sender", "unsubscribe-and-stop-senders"],
      ["connect gmail", "connect-gmail"], ["outlook", "connect-gmail"], ["my rule is not working", "rule-did-not-match"], ["send later", "write-and-send"], ["keyboard", "keyboard-shortcuts"],
      ["delete my account", "export-and-delete"], ["does the AI read my email", "what-the-ai-sees"], ["holiday", "rule-sets"], ["price list attachment", "attach-files"], ["slack", "notifications"], ["glossary", "words-we-use"],
    ];
    for (const [query, slug] of asked) expect(top(query).slice(0, 4), query).toContain(slug);
  });
  it("finds nothing for nonsense and survives odd input", () => {
    for (const query of ["", "   ", "zzqxv", "???", "<>", "%%%"]) expect(top(query).length, query).toBe(0);
    expect(() => top("a".repeat(5000))).not.toThrow();
  });
});
