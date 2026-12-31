import { randomUUID } from "node:crypto";
import type { PlannerDeps, Rule } from "@app/core";
import { createDb, createSandboxStore, ingestMessageEvent, migrate, upsertRule, type Db } from "@app/db";
import { SandboxMailProvider, type MailProvider } from "@app/mail";
import { createHandlers, type Engine } from "../src/pipeline";

export const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test";
export const ACCOUNT = "acct_test";
export const OWNER = "me@mycompany.com";

export async function setupDb(): Promise<Db> {
  const db = createDb(TEST_URL);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
  return db;
}

export async function reset(db: Db) {
  // Everything hangs off users by "on delete cascade". Far cheaper than truncate, which rewrites every table's files.
  await db.query("delete from users");
  await db.query("delete from jobs");
  await db.query("insert into users (id, email) values ('user_test', $1)", [OWNER]);
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_test', 'sandbox', $2)", [ACCOUNT, OWNER]);
}

/** Planner steps that fail the test when a model would be called unexpectedly. */
export function fakePlanner(overrides: Partial<PlannerDeps> = {}): PlannerDeps & { calls: string[] } {
  const calls: string[] = [];
  const guard = (name: keyof PlannerDeps) => async (...args: any[]) => {
    calls.push(name);
    const fn = overrides[name] as any;
    if (!fn) throw new Error(`${name} should not be called`);
    return fn(...args);
  };
  return { calls, classify: guard("classify"), extractLead: guard("extractLead"), draftReply: guard("draftReply") } as any;
}

export function engineFor(db: Db, planner: PlannerDeps, wrap?: (provider: MailProvider) => MailProvider): Engine {
  return {
    db,
    planner,
    confidenceThreshold: 0.7,
    providerFor: (account) => {
      const provider = new SandboxMailProvider(createSandboxStore(db, account.id), account.email);
      return wrap ? wrap(provider) : provider;
    },
  };
}

export const handlersFor = (engine: Engine) => createHandlers(engine);

export async function addRule(db: Db, rule: Partial<Rule> & { name: string }): Promise<string> {
  const id = rule.id ?? `rule_${randomUUID()}`;
  await upsertRule(db, ACCOUNT, {
    id, enabled: true, kind: "standard", instructions: null, conditions: {}, matchMode: "all",
    trustLevel: "auto_reversible", actions: [], leadSource: null, ...rule,
  });
  return id;
}

/** Deliver an email to the sandbox mailbox and push the event, as a provider would. */
export async function deliver(
  db: Db,
  email: { from: string; subject: string; body: string; authPass?: boolean; id?: string; threadId?: string; cc?: string[]; headers?: Record<string, string> },
) {
  const id = email.id ?? `sbx_${randomUUID()}`;
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: email.threadId ?? `t_${id}`, kind: "inbound", fromName: null, fromEmail: email.from, toEmail: OWNER,
    subject: email.subject, body: email.body, labels: [], archived: false, isRead: false, starred: false,
    authPass: email.authPass ?? true, createdAt: new Date(), cc: email.cc, headers: email.headers,
  });
  await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: `evt_${id}`, messageId: id, payload: { messageId: id } });
  return id;
}

export const mailbox = (db: Db, id: string) => createSandboxStore(db, ACCOUNT).get(id);
export const actionsFor = (db: Db, messageId: string) =>
  db.query("select a.* from actions_log a join decisions d on d.id = a.decision_id where d.message_id = $1 order by a.position", [messageId]);
export const decisionFor = async (db: Db, messageId: string) => (await db.query("select * from decisions where message_id = $1", [messageId]))[0];
export const sent = (db: Db) => db.query("select * from sandbox_messages where kind = 'sent' order by created_at");
