import { randomUUID } from "node:crypto";
import { createSandboxStore, enqueueScheduled, createSession, getDb, migrate, upsertRule, type Db } from "@app/db";
import { NextRequest } from "next/server";
import { NotAllowedError } from "@/lib/account";
import { classifyRequest, type RouteNeed } from "@/lib/auth/access";
import { runAs } from "@/lib/auth/context";
import { sessionCookieName } from "@/lib/auth/policy";
import { proxy } from "@/proxy";

/**
 * Helpers for testing the web app's route handlers without a server: the
 * handler is imported and called with a real Request, against the test
 * database. Nothing here imports the worker; rows the worker would have
 * written (decisions, actions) are inserted directly.
 *
 *   import { POST } from "@/app/api/rules/route";
 *   const result = await call(POST, { body: { name: "Receipts", ... } });
 *   expect(result.status).toBe(200);
 *
 * Handlers that take an id: call(PUT, { params: { id }, body }).
 *
 * Who is calling: every call is made as the signed-in owner of ACCOUNT unless
 * you say otherwise.
 *   call(GET, { as: "other" })    the second person, who owns OTHER
 *   call(GET, { as: "nobody" })   not signed in (routes answer 401)
 *   call(GET, { as: { token } })  any session token, for example an expired one
 * `call` runs the handler alone. To run the request-interception layer
 * (proxy.ts) in front of it, as a real request would, use `callThroughProxy`.
 */

export const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test";
// Route handlers reach the database through getDb(), which reads DATABASE_URL the first time it is called.
process.env.DATABASE_URL = TEST_URL;

/** The mailbox the routes act on (it belongs to the person `call` signs in as), and a second person's mailbox whose rows must stay out of reach. */
export const ACCOUNT = "acct_web";
export const OTHER = "acct_other";
export const OWNER = "me@mycompany.test";
/** The two people `reset` creates: USER owns ACCOUNT, OTHER_USER owns OTHER. */
export const USER = "user_web";
export const OTHER_USER = "user_other";

export type Caller = "web" | "other" | "nobody" | { token: string | null };
const tokens: { web: string | null; other: string | null } = { web: null, other: null };

/** The session token of one of the two signed-in people (valid after `reset`). */
export function tokenFor(who: "web" | "other"): string {
  const token = tokens[who];
  if (!token) throw new Error("No session yet: call reset(db) first.");
  return token;
}
const tokenOf = (caller: Caller = "web"): string | null => (caller === "nobody" ? null : typeof caller === "string" ? tokenFor(caller) : caller.token);

/** A clean schema in the test database. Call once per file, in beforeAll. */
export async function setupDb(): Promise<Db> {
  const db = getDb();
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
  return db;
}

/** Empties every table, creates the two people with one mailbox each, and signs both in. Call in beforeEach. */
export async function reset(db: Db, provider = "sandbox") {
  await db.query("delete from users");
  await db.query("delete from jobs");
  await db.query("delete from audit_events"); // outlives its user on purpose, so deleting users leaves it
  await db.query("insert into users (id, email) values ('user_web', $1), ('user_other', 'them@elsewhere.test')", [OWNER]);
  await db.query(
    `insert into mail_accounts (id, user_id, provider, email, created_at) values
       ($1, 'user_web', $3, $4, now() - interval '2 days'),
       ($2, 'user_other', 'sandbox', 'them@elsewhere.test', now() - interval '1 day')`,
    [ACCOUNT, OTHER, provider, OWNER],
  );
  tokens.web = (await createSession(db, { userId: USER, method: "dev", userAgent: "vitest" })).token;
  tokens.other = (await createSession(db, { userId: OTHER_USER, method: "dev", userAgent: "vitest" })).token;
}

type Handler = (...args: any[]) => Response | Promise<Response>;
export type CallOptions = {
  /** Sent as JSON. Pass `raw` instead to send text that is not JSON. */
  body?: unknown;
  raw?: string;
  /** Route parameters, for handlers under a [param] folder. */
  params?: Record<string, string>;
  method?: string;
  /** Path and query, when the handler reads them. */
  url?: string;
  headers?: Record<string, string>;
  /** Who is calling. Default: the signed-in owner of ACCOUNT. */
  as?: Caller;
  /** What the request does. Default: what the address in `url` does, or for a bare handler "read" for GET and "act" for the rest. */
  need?: RouteNeed;
};
export type CallResult = { status: number; json: any; text: string; headers: Headers };

/** Calls a route handler the way Next would and reads the answer. `json` is null when the body is not JSON. */
export async function call(handler: Handler, options: CallOptions = {}): Promise<CallResult> {
  const hasBody = options.body !== undefined || options.raw !== undefined;
  // A NextRequest, as Next itself passes: handlers may read request.nextUrl and request.cookies.
  const request = new NextRequest(new URL(options.url ?? "/", "http://test.local"), {
    method: options.method ?? (hasBody ? "POST" : "GET"),
    headers: { ...(hasBody ? { "content-type": "application/json" } : {}), ...options.headers },
    body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });
  return run(handler, request, options, options.need ?? classifyRequest(request.method, request.nextUrl.pathname).need);
}

/** Runs a handler as the caller. A refusal that lib/account.ts throws (the second check, behind the proxy) is read as the 403 it stands for. */
async function run(handler: Handler, request: NextRequest, options: Pick<CallOptions, "as" | "params">, need: RouteNeed): Promise<CallResult> {
  try {
    return await read(await runAs(tokenOf(options.as), () => handler(request, { params: Promise.resolve(options.params ?? {}) }), need));
  } catch (error) {
    if (!(error instanceof NotAllowedError)) throw error;
    return read(Response.json({ error: error.message, thrown: true }, { status: 403 }));
  }
}

async function read(response: Response): Promise<CallResult> {
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the caller reads `text`.
  }
  return { status: response.status, json, text, headers: response.headers };
}

export type ProxyCallOptions = Omit<CallOptions, "url"> & {
  /** The address being requested, for example "/api/rules". The proxy decides by it. */
  path: string;
  /** A same-site `Origin` header is sent with state-changing requests unless this is false or `headers` sets one. */
  sameSite?: boolean;
};

function proxyRequest(options: ProxyCallOptions): NextRequest {
  const hasBody = options.body !== undefined || options.raw !== undefined;
  const method = options.method ?? (hasBody ? "POST" : "GET");
  const token = tokenOf(options.as);
  const headers: Record<string, string> = { host: "test.local" };
  if (hasBody) headers["content-type"] = "application/json";
  if (token) headers.cookie = `${sessionCookieName()}=${token}`;
  if (options.sameSite !== false && !["GET", "HEAD"].includes(method)) headers.origin = "http://test.local";
  return new NextRequest(new URL(options.path, "http://test.local"), {
    method, headers: { ...headers, ...options.headers }, body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });
}

/** True when the proxy let the request through to the route (rather than answering itself). */
const passed = (response: Response) => response.headers.get("x-middleware-next") === "1";

/** Runs only the request-interception layer (proxy.ts) and returns its answer. `passed` is true when it let the request through. */
export async function callProxy(options: ProxyCallOptions): Promise<CallResult & { passed: boolean }> {
  const response = await proxy(proxyRequest(options));
  return { ...(await read(response)), passed: passed(response) };
}

/** A request the way the server handles it: the proxy first, then the route handler if the proxy lets it through. */
export async function callThroughProxy(handler: Handler, options: ProxyCallOptions): Promise<CallResult> {
  const request = proxyRequest(options);
  const gate = await proxy(request);
  if (!passed(gate)) return read(gate);
  return run(handler, request, options, classifyRequest(request.method, request.nextUrl.pathname).need);
}

export const VALID_RULE = { name: "Receipts", conditions: { subject: "receipt, invoice" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] };

/** A stored rule for an account. Returns its id. */
export async function addRule(db: Db, accountId: string, name: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const id = `rule_${randomUUID()}`;
  await upsertRule(db, accountId, {
    id, name, enabled: true, kind: "standard", instructions: null, conditions: { subject: "receipt" }, matchMode: "all",
    trustLevel: "auto_reversible", actions: [{ type: "archive" }], leadSource: null, ...overrides,
  } as Parameters<typeof upsertRule>[2]);
  return id;
}

/** An email in an account's sandbox mailbox with a decision and one action in the given state, as the worker would leave them. Returns the ids. */
export async function addAction(
  db: Db,
  accountId: string,
  action: { status?: string; type?: string; tier?: number; params?: Record<string, unknown>; inverse?: Record<string, unknown> | null } = {},
): Promise<{ actionId: string; decisionId: string; messageId: string }> {
  const messageId = `sbx_${randomUUID()}`;
  const decisionId = `dec_${randomUUID()}`;
  const actionId = `act_${randomUUID()}`;
  const status = action.status ?? "awaiting_approval";
  await createSandboxStore(db, accountId).insert({
    id: messageId, threadId: `t_${messageId}`, kind: "inbound", fromName: null, fromEmail: "billing@shop.test", toEmail: OWNER,
    subject: "Your receipt", body: "Thanks for your order.", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(),
  });
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status)
     values ($1, $2, $3, $4, 'billing@shop.test', 'Your receipt', 'Matched the test rule', $5)`,
    [decisionId, accountId, messageId, `t_${messageId}`, status === "awaiting_approval" ? "awaiting_approval" : "applied"],
  );
  await db.query(
    `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, inverse, applied_at)
     values ($1, $2, 0, $3, $4, $5, $6, 'Test', $7, $8)`,
    [actionId, decisionId, action.type ?? "archive", action.tier ?? 1, JSON.stringify(action.params ?? {}), status, action.inverse == null ? null : JSON.stringify(action.inverse), status === "applied" ? new Date() : null],
  );
  return { actionId, decisionId, messageId };
}

/** An email with one delayed action waiting for its time, one day ahead unless `runAt` says otherwise, with its job in the queue. */
export async function addScheduled(db: Db, accountId: string, options: { runAt?: Date; type?: string; tier?: number; params?: Record<string, unknown>; ruleId?: string; ruleName?: string } = {}) {
  const made = await addAction(db, accountId, { status: "scheduled", type: options.type, tier: options.tier, params: options.params });
  const runAt = options.runAt ?? new Date(Date.now() + 86_400_000);
  await db.query("update actions_log set run_at = $2, delay_minutes = 1440, cancel_if = '{replied}', rule_id = $3, rule_name = $4 where id = $1", [made.actionId, runAt, options.ruleId ?? null, options.ruleName ?? null]);
  await db.query("update decisions set status = 'scheduled' where id = $1", [made.decisionId]);
  await enqueueScheduled(db, made.actionId, runAt);
  return { ...made, runAt };
}

export const actionRow = async (db: Db, id: string) => (await db.query("select * from actions_log where id = $1", [id]))[0];
export const jobsOfType = (db: Db, type: string) => db.query("select * from jobs where type = $1 order by id", [type]);
