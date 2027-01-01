// Enforces the module boundaries in docs/BUILD_PLAN.md. Fails CI on a violation.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;

// What each workspace may import from the others.
const ALLOWED = {
  "packages/core": [],
  "packages/mail": ["@app/core"],
  "packages/calendar": ["@app/core"],
  "packages/ai": ["@app/core"],
  // Opens strangers' web pages. It knows nothing of the mailbox or the database.
  "packages/browser": ["@app/core"],
  "packages/db": ["@app/core", "@app/mail"],
  "packages/evals": ["@app/core", "@app/ai"],
  "apps/worker": ["@app/core", "@app/browser", "@app/calendar", "@app/mail", "@app/ai", "@app/db", "@app/evals"],
  // The web app never imports the worker or the AI layer, and never calls a mail provider.
  // Of the eval harness it may read the dataset and the names, never the runner (which calls models).
  "apps/web": ["@app/core", "@app/mail", "@app/db", "@app/evals/dataset", "@app/evals/view"],
};
// The web app's tests (apps/web/test) are part of apps/web: the same imports are allowed and forbidden there.
// Relative imports must not be a way around the list above.
const WEB_RELATIVE_FORBIDDEN = /from\s+["'](?:\.\.\/)+(?:apps\/)?worker\/|from\s+["'](?:\.\.\/)+(?:\.\.\/)*packages\/ai\//;
// Only the worker may construct a provider that can change a real mailbox.
const WEB_FORBIDDEN = /\b(ComposioGmailProvider|SandboxMailProvider)\b/;
// The one exception to "AI runs in the worker": the assistant beside the screens streams its answer to an open page.
const MODEL_LIBRARY = /(?:from|import)\s*\(?\s*["'](?:ai|@ai-sdk\/[a-z-]+|@copilotkit\/runtime[a-z0-9/-]*)["']/;
const MODEL_DOOR = "apps/web/lib/companion/runtime.ts";
// The second door: words from a recording, and the short texts around talking, while a person waits.
const VOICE_DOOR = "apps/web/lib/voice/model.ts";
const MODEL_ADDRESS = /chat\/completions|audio\/transcriptions|\bcreateOpenAI\b/;
const CORE_FORBIDDEN = /from\s+["'](node:(fs|net|http|https|child_process)|pg|next\/.*)["']|\bfetch\(/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    // Build output: .next, and the per-engineer .next-<name> folders.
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
    for (const match of source.matchAll(/(?:from|import)\s*\(?\s*["'](@app\/[a-z/-]+)["']/g)) {
      if (!allowed.includes(match[1])) problems.push(`${where}: may not import ${match[1]}`);
    }
    if (workspace === "packages/core" && !where.includes("/test/") && CORE_FORBIDDEN.test(source)) problems.push(`${where}: core must not do I/O`);
    if (workspace === "apps/web" && WEB_FORBIDDEN.test(source)) problems.push(`${where}: the web app must not construct a mail provider`);
    if (workspace === "apps/web" && WEB_RELATIVE_FORBIDDEN.test(source)) problems.push(`${where}: the web app (and its tests) must not import the worker or the AI layer, by any path`);
    if (workspace === "apps/web" && !where.includes("/test/") && MODEL_LIBRARY.test(source) && where !== MODEL_DOOR) problems.push(`${where}: only ${MODEL_DOOR} may talk to a model from the web app`);
    if (workspace === "apps/web" && !where.includes("/test/") && MODEL_ADDRESS.test(source) && where !== MODEL_DOOR && where !== VOICE_DOOR) problems.push(`${where}: only ${MODEL_DOOR} and ${VOICE_DOOR} may call a model from the web app`);
    if (source.split("\n").length > 400) problems.push(`${where}: over 400 lines`);
  }
}

// Guard against the walk silently missing the web tests (a renamed folder would otherwise pass unchecked).
if (![...files(join(root, "apps/web"))].some((file) => relative(root, file).startsWith("apps/web/test/"))) problems.push("apps/web/test: no test files found, so the web tests are not being checked");

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("Module boundaries OK");
