import { randomUUID } from "node:crypto";
import { createSandboxStore, getDb, migrate, upsertRule, type Db } from "@app/db";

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
 */

export const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test";
// Route handlers reach the database through getDb(), which reads DATABASE_URL the first time it is called.
process.env.DATABASE_URL = TEST_URL;

/** The account the routes act as (the oldest one), and a second account whose rows must stay out of reach. */
export const ACCOUNT = "acct_web";
export const OTHER = "acct_other";
export const OWNER = "me@mycompany.test";

/** A clean schema in the test database. Call once per file, in beforeAll. */
export async function setupDb(): Promise<Db> {
  const db = getDb();
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
  return db;
}

/** Empties every table and creates the two accounts. Call in beforeEach. */
export async function reset(db: Db, provider = "sandbox") {
  await db.query("delete from users");
  await db.query("delete from jobs");
  await db.query("insert into users (id, email) values ('user_web', $1), ('user_other', 'them@elsewhere.test')", [OWNER]);
  await db.query(
    `insert into mail_accounts (id, user_id, provider, email, created_at) values
       ($1, 'user_web', $3, $4, now() - interval '2 days'),
       ($2, 'user_other', 'sandbox', 'them@elsewhere.test', now() - interval '1 day')`,
    [ACCOUNT, OTHER, provider, OWNER],
  );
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
};
export type CallResult = { status: number; json: any; text: string; headers: Headers };

/** Calls a route handler the way Next would and reads the answer. `json` is null when the body is not JSON. */
export async function call(handler: Handler, options: CallOptions = {}): Promise<CallResult> {
  const hasBody = options.body !== undefined || options.raw !== undefined;
  const request = new Request(new URL(options.url ?? "/", "http://test.local"), {
    method: options.method ?? (hasBody ? "POST" : "GET"),
    headers: { ...(hasBody ? { "content-type": "application/json" } : {}), ...options.headers },
    body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });
  const response = await handler(request, { params: Promise.resolve(options.params ?? {}) });
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the caller reads `text`.
  }
  return { status: response.status, json, text, headers: response.headers };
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

export const actionRow = async (db: Db, id: string) => (await db.query("select * from actions_log where id = $1", [id]))[0];
export const jobsOfType = (db: Db, type: string) => db.query("select * from jobs where type = $1 order by id", [type]);
