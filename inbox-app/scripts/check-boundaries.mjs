// Enforces the module boundaries in docs/BUILD_PLAN.md. Fails CI on a violation.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;

// What each workspace may import from the others.
const ALLOWED = {
  "packages/core": [],
  "packages/mail": ["@app/core"],
  "packages/ai": ["@app/core"],
  "packages/db": ["@app/core", "@app/mail"],
  "apps/worker": ["@app/core", "@app/mail", "@app/ai", "@app/db"],
  // The web app never imports the worker or the AI layer, and never calls a mail provider.
  "apps/web": ["@app/core", "@app/mail", "@app/db"],
};
// Only the worker may construct a provider that can change a real mailbox.
const WEB_FORBIDDEN = /\b(ComposioGmailProvider|SandboxMailProvider)\b/;
const CORE_FORBIDDEN = /from\s+["'](node:(fs|net|http|https|child_process)|pg|next\/.*)["']|\bfetch\(/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".next")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx|mjs)$/.test(name)) yield path;
  }
}

const problems = [];
for (const [workspace, allowed] of Object.entries(ALLOWED)) {
  for (const file of files(join(root, workspace))) {
    const source = readFileSync(file, "utf8");
    const where = relative(root, file);
    for (const match of source.matchAll(/from\s+["'](@app\/[a-z]+)["']/g)) {
      if (!allowed.includes(match[1])) problems.push(`${where}: may not import ${match[1]}`);
    }
    if (workspace === "packages/core" && !where.includes("/test/") && CORE_FORBIDDEN.test(source)) problems.push(`${where}: core must not do I/O`);
    if (workspace === "apps/web" && WEB_FORBIDDEN.test(source)) problems.push(`${where}: the web app must not construct a mail provider`);
    if (source.split("\n").length > 400) problems.push(`${where}: over 400 lines`);
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("Module boundaries OK");
