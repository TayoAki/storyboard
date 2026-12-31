import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Every address written in the app's own code and help articles leads to a page that exists. */
const web = fileURLToPath(new URL("..", import.meta.url));
const files = (folder: string, wanted: RegExp): string[] =>
  readdirSync(join(web, folder), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && wanted.test(entry.name)).map((entry) => join(entry.parentPath, entry.name));

const pages = files("app", /^page\.tsx$/).map((file) => {
  const address = `/${relative(join(web, "app"), file)}`.replace(/\/page\.tsx$/, "").replace(/\/\([^)]*\)/g, "");
  return new RegExp(`^${address.split("/").map((part) => (part.startsWith("[") ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/")}$`);
});
const exists = (address: string) => pages.some((page) => page.test(address === "/" ? "" : address));

// Only addresses written out in full: one that is put together from parts cannot be judged here.
const WRITTEN = [/(?:href|backHref)\s*[=:]\s*\{?\s*"(\/[^"\s]*)"/g, /(?:push|replace|redirect)\("(\/[^"\s]*)"/g, /\]\((\/[^)\s$]*)\)/g];
const NOT_PAGES = /^\/(api|_next|demo|address$)|\.\w+$/;

describe("links", () => {
  it("lead to pages that exist", () => {
    const seen: string[] = [];
    const dead: string[] = [];
    for (const file of ["app", "components", "lib", "content"].flatMap((folder) => files(folder, /\.tsx?$/))) {
      const text = readFileSync(file, "utf8");
      for (const pattern of WRITTEN) for (const match of text.matchAll(pattern)) {
        const address = match[1]!.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");
        if (NOT_PAGES.test(address)) continue;
        seen.push(address);
        if (!exists(address)) dead.push(`${address} in ${relative(web, file)}`);
      }
    }
    expect(seen.length).toBeGreaterThan(300);
    expect(dead).toEqual([]);
    expect(exists("/developers/keys")).toBe(false); // the check itself can fail
  });
});
