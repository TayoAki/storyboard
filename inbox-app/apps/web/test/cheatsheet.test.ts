import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const root = resolve(__dirname, "../../..");
it("every path in the cheat sheet exists", () => {
  const text = readFileSync(resolve(root, "docs/CHEATSHEET.md"), "utf8");
  const paths = [...text.matchAll(/`((?:apps|packages)\/[^`\s]+|\.env\.example)`/g)].map((match) => match[1]!).filter((path) => !path.includes("<") && !path.includes("something"));
  expect(paths.length).toBeGreaterThan(40);
  expect(paths.filter((path) => !existsSync(resolve(root, path)))).toEqual([]);
});
