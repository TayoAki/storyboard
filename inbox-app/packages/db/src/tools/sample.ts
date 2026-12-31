import { randomUUID } from "node:crypto";
import { WEBHOOK_EVENT_NAMES, WEBHOOK_TRIES } from "@app/core";
import type { Db, Queryable } from "../db";
import type { MailAccount } from "../repo";
import { callDigest, sha256 } from "./digest";
import { MODERN_PROTOCOL } from "./protocol";
import type { ToolResult } from "./connections";

/**
 * Made-up connections, calls and webhooks for a sandbox mailbox, so the
 * screens can be looked at full. Every row is marked `sample`: the worker
 * never calls one, none can be approved, and the screens say what it is.
 */
const text = (description: string, extra: object = {}) => ({ type: "string", description, ...extra });
const BOARD = [
  { name: "create_card", title: "Create a card", description: "Adds a card to a list on the board.", annotations: { readOnlyHint: false, destructiveHint: false }, allowed: true,
    inputSchema: { type: "object", required: ["list", "title"], properties: { list: text("Which list", { enum: ["To do", "Doing", "Done"] }), title: text("The title of the card", { maxLength: 120 }), notes: text("Longer notes"), due_in_days: { type: "integer", description: "Days until it is due" }, urgent: { type: "boolean", description: "Put it at the top" } } } },
  { name: "find_cards", title: "Find cards", description: "Looks for cards with these words.", annotations: { readOnlyHint: true }, allowed: true, inputSchema: { type: "object", required: ["words"], properties: { words: text("Words to look for") } } },
  { name: "move_card", title: "Move a card", description: "Moves a card to another list. Since the last update it also tells everyone on the board.", annotations: null, allowed: true, changed: "Moves a card to another list.", inputSchema: { type: "object", required: ["card", "list"], properties: { card: text("The card’s number"), list: text("Where to") } } },
  { name: "delete_board", title: "Delete the board", description: "Deletes the board and every card on it.", annotations: { destructiveHint: true }, allowed: false, inputSchema: { type: "object", properties: {} } },
];
const BOOKS = [{ name: "record_expense", title: null, description: "Writes one expense in the cash book.", annotations: null, allowed: true, inputSchema: { type: "object", required: ["supplier", "amount"], properties: { supplier: text("Who was paid"), amount: { type: "number", description: "In euros" } } } }];

export async function hasToolSamples(db: Queryable, accountId: string): Promise<boolean> {
  return (await db.query("select 1 from tool_connections where mail_account_id = $1 and sample union all select 1 from webhooks where mail_account_id = $1 and sample limit 1", [accountId])).length > 0;
}

export async function removeToolSamples(db: Db, accountId: string): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("delete from tool_calls where mail_account_id = $1 and sample", [accountId]);
    await tx.query("delete from tool_connections where mail_account_id = $1 and sample", [accountId]);
    await tx.query("delete from webhooks where mail_account_id = $1 and sample", [accountId]);
  });
}

export async function fillToolSamples(db: Db, account: Pick<MailAccount, "id" | "provider">): Promise<ToolResult> {
  if (account.provider !== "sandbox") return { ok: false, error: "Sample data can only be added to a sandbox mailbox." };
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [account.id]);
    if (await hasToolSamples(tx, account.id)) return { ok: false as const, error: "The sample data is already here." };
    const board = await connection(tx, account.id, { name: "Team board", url: "https://board.tools.example/mcp", status: "ready", serverName: "Board tools", tools: BOARD, minutes: 42 });
    const books = await connection(tx, account.id, { name: "Cash book", url: "https://books.tools.example/mcp", status: "failed", serverName: "Bookkeeping", tools: BOOKS, minutes: 60 * 30, error: "The server could not be reached in time." });
    const step = (toolId: string, name: string, values: object) => tx.query("insert into tool_steps (id, mail_account_id, tool_id, name, values_from) values ($1,$2,$3,$4,$5)", [`tst_${randomUUID()}`, account.id, toolId, name, JSON.stringify(values)]);
    await step(board.tools.create_card!.id, "Card for a new lead", { list: { source: "fixed", text: "To do" }, title: { source: "subject" }, notes: { source: "ai", text: "what the person wants, in one sentence" } });
    await step(books.tools.record_expense!.id, "Write down an expense", { supplier: { source: "sender_name" }, amount: { source: "ai", text: "the total amount" } });

    const calls: [typeof board, string, object, string, string | null, string | null, number, string[]?][] = [
      [board, "create_card", { list: "To do", title: "Quote for 40 desks", notes: "Wants 40 standing desks delivered in March." }, "waiting", null, null, 3, ["notes"]],
      [board, "create_card", { list: "To do", title: "Call back Northwind", urgent: true }, "waiting", null, null, 25],
      [board, "find_cards", { words: "desk" }, "done", "2 cards\n#41 Quote for 12 desks (Done)\n#58 Desk repair (Doing)", null, 60],
      [board, "create_card", { list: "To do", title: "Send contract to Lena" }, "done", "Created card #61.", null, 60 * 26],
      [board, "move_card", { card: "999", list: "Done" }, "tool_error", "There is no card 999.", "The tool ran and reported a problem.", 60 * 27],
      [books, "record_expense", { supplier: "Paper & Ink", amount: 84.5 }, "failed", null, "The server could not be reached in time.", 60 * 30],
      [books, "record_expense", { supplier: "Paper & Ink", amount: 84.5 }, "unknown", null, "There was no answer in time.", 60 * 31],
      [board, "create_card", { list: "To do", title: "Win a prize now" }, "rejected", null, null, 60 * 50],
    ];
    for (const [server, tool, args, status, result, error, minutes, ai] of calls) {
      const { id: toolId, fingerprint } = server.tools[tool]!;
      const argumentsText = JSON.stringify(args);
      const digest = callDigest({ connectionId: server.id, url: server.url, toolName: tool, toolFingerprint: fingerprint, argumentsText });
      const decided = !["waiting", "rejected"].includes(status);
      await tx.query(
        `insert into tool_calls (id, mail_account_id, connection_id, tool_id, connection_name, url, tool_name, tool_fingerprint, arguments_text, digest, ai_fields, status, approved_digest, approved_by, approved_at, attempts, result_text, error, http_status, duration_ms, sample, created_at, finished_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, case when $15 then now() - make_interval(mins => $16) end, $17,$18,$19,$20,$21, true, now() - make_interval(mins => $16 + 1), case when $12 = 'waiting' then null else now() - make_interval(mins => $16) end)`,
        [`tcl_${randomUUID()}`, account.id, server.id, toolId, server.name, server.url, tool, fingerprint, argumentsText, digest, ai ?? [], status, decided ? digest : null, decided ? "you" : null, decided, minutes, decided ? 1 : 0, result, error, result ? 200 : null, decided ? 180 + minutes : null],
      );
    }
    await webhook(tx, account.id, "Sales dashboard", "https://dashboard.example/hooks/inbox", ["email.matched", "action.done"], 0);
    await webhook(tx, account.id, "Old phone alerts", "https://alerts.example/in", ["action.waiting", "action.failed"], 5);
    return { ok: true as const };
  });
}

type Made = { id: string; name: string; url: string; tools: Record<string, { id: string; fingerprint: string }> };
async function connection(tx: Queryable, accountId: string, input: { name: string; url: string; status: string; serverName: string; error?: string; minutes: number; tools: { name: string; title: string | null; description: string; annotations: object | null; allowed: boolean; changed?: string; inputSchema: object }[] }): Promise<Made> {
  const id = `tcn_${randomUUID()}`;
  await tx.query(
    `insert into tool_connections (id, mail_account_id, name, url, status, error, protocol, server_name, server_version, last_checked_at, last_ok_at, sample, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,'2.1', now() - interval '20 minutes', now() - make_interval(mins => $9), true, now() - interval '12 days')`,
    [id, accountId, input.name, input.url, input.status, input.error ?? null, MODERN_PROTOCOL, input.serverName, input.minutes],
  );
  const tools: Made["tools"] = {};
  for (const tool of input.tools) {
    const definition = { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations };
    const fingerprint = sha256(JSON.stringify([tool.name, definition]));
    const before = tool.changed ? { ...definition, description: tool.changed } : definition;
    const made = `tdf_${randomUUID()}`;
    await tx.query(
      `insert into tool_definitions (id, connection_id, mail_account_id, name, title, description, input_schema, annotations, fingerprint, allowed_fingerprint, allowed_definition, allowed_at, changed_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, case when $12 then now() - interval '11 days' end, case when $13 then now() - interval '2 days' end)`,
      [made, id, accountId, tool.name, tool.title, tool.description, JSON.stringify(tool.inputSchema), tool.annotations ? JSON.stringify(tool.annotations) : null, fingerprint, tool.allowed ? (tool.changed ? sha256(JSON.stringify([tool.name, before])) : fingerprint) : null, tool.allowed ? JSON.stringify(before) : null, tool.allowed, Boolean(tool.changed)],
    );
    tools[tool.name] = { id: made, fingerprint };
  }
  return { id, name: input.name, url: input.url, tools };
}

/** Nothing here is a working signing key: a sample is never sent. */
async function webhook(tx: Queryable, accountId: string, name: string, url: string, events: string[], failures: number): Promise<void> {
  const id = `wh_${randomUUID()}`;
  await tx.query(
    `insert into webhooks (id, mail_account_id, name, url, events, status, paused_by, paused_reason, secret_enc, secret_hint, failures, last_ok_at, sample, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'sample','•••••',$9, now() - make_interval(hours => $10), true, now() - interval '20 days')`,
    [id, accountId, name, url, WEBHOOK_EVENT_NAMES.filter((event) => events.includes(event)), failures ? "paused" : "active", failures ? "failures" : null, failures ? "10 tries in a row failed. The last problem: It answered with status 502." : null, failures ? 10 : 0, failures ? 90 : 1],
  );
  for (let n = 0; n < 34; n++) {
    const failed = failures > 0 ? n < 3 : n === 6;
    const waits = failures > 0 && n < 2;
    const event = events[n % events.length]!;
    const delivery = `whd_${randomUUID()}`;
    const minutes = 5 + n * 197;
    const facts = event === "email.matched" ? { decisionId: randomUUID(), ruleName: "Website leads", matchedBy: "static" } : { actionId: randomUUID(), action: "label", status: event === "action.done" ? "applied" : event === "action.waiting" ? "awaiting_approval" : "failed", ruleName: "Receipts" };
    await tx.query(
      `insert into webhook_deliveries (id, webhook_id, mail_account_id, event, payload, status, attempts, created_at, finished_at) values ($1,$2,$3,$4,$5,$6,$7, now() - make_interval(mins => $8), case when $6 = 'queued' then null else now() - make_interval(mins => $8 - 1) end)`,
      [delivery, id, accountId, event, JSON.stringify({ type: event, timestamp: new Date(Date.now() - minutes * 60_000).toISOString(), data: facts }), waits ? "queued" : failed ? "failed" : "delivered", waits ? 2 : failed ? WEBHOOK_TRIES : 1, minutes],
    );
    const tries = waits ? 2 : failed ? WEBHOOK_TRIES : 1;
    for (let number = 1; number <= tries; number++) {
      const bad = failed || waits;
      await tx.query("insert into webhook_attempts (delivery_id, mail_account_id, number, http_status, error, answer, duration_ms, created_at) values ($1,$2,$3,$4,$5,$6,$7, now() - make_interval(mins => $8))", [delivery, accountId, number, bad ? 502 : 200, bad ? "It answered with status 502." : null, bad ? "Bad gateway" : "ok", 90 + ((n * 37) % 160), Math.max(0, minutes - number)]);
    }
  }
}
