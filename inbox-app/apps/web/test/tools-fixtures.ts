import { randomBytes } from "node:crypto";
import { connectionRow, createApiKey, createConnection, createWebhook, getToolCall, insertCall, listDefinitions, saveDiscovery, saveStep, setToolAllowed, type Db } from "@app/db";
import * as appConnection from "@/app/api/apps/connections/[id]/route";
import * as toolCallRead from "@/app/api/tools/calls/[id]/route";
import * as toolCallDecide from "@/app/api/tools/calls/[id]/decide/route";
import * as toolCheck from "@/app/api/tools/connections/[id]/check/route";
import * as toolConnection from "@/app/api/tools/connections/[id]/route";
import * as toolTry from "@/app/api/tools/definitions/[id]/try/route";
import * as toolAllow from "@/app/api/tools/definitions/[id]/route";
import * as toolKey from "@/app/api/tools/server/keys/[id]/route";
import * as toolStep from "@/app/api/tools/steps/[id]/route";
import * as webhookResend from "@/app/api/tools/webhooks/deliveries/[id]/resend/route";
import * as webhookSecret from "@/app/api/tools/webhooks/[id]/secret/route";
import * as webhookTest from "@/app/api/tools/webhooks/[id]/test/route";
import * as webhook from "@/app/api/tools/webhooks/[id]/route";
import { addAction } from "./helpers";

process.env.APP_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/** A connection the worker has looked at, one allowed tool and one that is not, a step, calls and a webhook, as they would be in real use. Nothing is called. */
export async function toolFixtures(db: Db, accountId: string, label = "Private") {
  const must = <T extends { ok: boolean }>(result: T) => { if (!result.ok) throw new Error(JSON.stringify(result)); return result as Extract<T, { ok: true }>; };
  const connection = must(await createConnection(db, accountId, { name: `${label} board`, url: `https://${label.toLowerCase()}.example.com/mcp`, secret: "abc-def-ghi-jkl" })).id;
  const spareConnection = must(await createConnection(db, accountId, { name: `${label} spare`, url: `https://${label.toLowerCase()}-spare.example.com/mcp` })).id;
  const tool = (name: string) => ({ name, title: null, description: `${label} words`, annotations: null, fingerprint: `f-${name}`, inputSchema: { type: "object", required: ["title"], properties: { title: { type: "string" } } } });
  await saveDiscovery(db, (await connectionRow(db, accountId, connection))!, { ok: true, protocol: "2026-07-28", serverName: label, serverVersion: "1", leftOut: [], tools: [tool("add_card"), tool("other")] });
  const definitions = await listDefinitions(db, accountId, connection);
  const [allowed, other] = [definitions.find((entry) => entry.name === "add_card")!, definitions.find((entry) => entry.name === "other")!];
  must(await setToolAllowed(db, accountId, allowed.id, { fingerprint: allowed.fingerprint }));
  const step = must(await saveStep(db, accountId, { name: `${label} step`, toolId: allowed.id, values: { title: { source: "subject" } } })).id;
  const spareStep = must(await saveStep(db, accountId, { name: `${label} spare step`, toolId: allowed.id, values: { title: { source: "subject" } } })).id;
  const { actionId } = await addAction(db, accountId, { type: "call_tool", tier: 2, params: { toolId: step } });
  const server = { id: connection, name: `${label} board`, url: `https://${label.toLowerCase()}.example.com/mcp` };
  const call = (action?: string) => insertCall(db, { accountId, connection: server, tool: allowed, argumentsText: JSON.stringify({ title: `${label} title` }), actionId: action });
  const ruleCall = (await call(actionId))!;
  const handCall = (await call())!;
  const webhook = must(await createWebhook(db, accountId, { name: `${label} hook`, url: `https://${label.toLowerCase()}-hook.example.com/`, events: ["action.done"] })).id;
  const spareWebhook = must(await createWebhook(db, accountId, { name: `${label} spare hook`, url: `https://${label.toLowerCase()}-hook2.example.com/`, events: ["action.done"] })).id;
  const delivery = `whd_${label}`;
  await db.query("insert into webhook_deliveries (id, webhook_id, mail_account_id, event, payload, status, attempts, finished_at) values ($1,$2,$3,'action.done',$4,'failed',6, now())", [delivery, webhook, accountId, JSON.stringify({ type: "action.done", data: { ruleName: label } })]);
  TOOL_CALL.digest = (await getToolCall(db, accountId, ruleCall))!.digest;
  const appConnection = `tcn_app_${label}`;
  await db.query("insert into tool_connections (id, mail_account_id, name, url, app) values ($1,$2,$3,'composio://hackernews/open','hackernews')", [appConnection, accountId, `${label} news`]);
  return { appConnection, toolConnection: connection, spareToolConnection: spareConnection, toolAllowed: allowed.id, toolOther: other.id, toolStep: step, spareToolStep: spareStep, toolAction: actionId, toolCall: ruleCall, toolKey: (await createApiKey(db, accountId, { name: `${label} tool key`, scopes: ["read"] })).key.id, handToolCall: handCall, webhook, spareWebhook, webhookDelivery: delivery };
}

type ToolAttempt = { name: string; module: object; method: string; id: keyof Awaited<ReturnType<typeof toolFixtures>>; body?: unknown };
/** `digest` is filled in by `toolFixtures`: what was on the owner's screen. */
const TOOL_CALL = { decision: "reject", digest: "" };
/** Rows for auth-isolation-routes.test.ts: every route here that takes an id. */
export const TOOL_ATTEMPTS: ToolAttempt[] = [
  { name: "tool connection", module: toolConnection, method: "GET", id: "toolConnection" },
  { name: "tool connection edit", module: toolConnection, method: "PATCH", id: "toolConnection", body: { name: "Taken over" } },
  { name: "look at a tool connection again", module: toolCheck, method: "POST", id: "toolConnection" },
  { name: "allow a tool", module: toolAllow, method: "PATCH", id: "toolOther", body: { allowed: true, fingerprint: "f-other" } },
  { name: "try a tool", module: toolTry, method: "POST", id: "toolAllowed", body: { values: { title: "Taken over" } } },
  { name: "tool step edit", module: toolStep, method: "PUT", id: "toolStep", body: { name: "Taken over", values: { title: { source: "sender" } } } },
  { name: "tool step delete", module: toolStep, method: "DELETE", id: "spareToolStep" },
  { name: "read a tool call", module: toolCallRead, method: "GET", id: "toolCall" },
  { name: "what the assistant may look up in an app", module: appConnection, method: "PATCH", id: "appConnection", body: { lookups: true } },
  { name: "decide a tool call", module: toolCallDecide, method: "POST", id: "toolCall", body: TOOL_CALL },
  { name: "tool connection delete", module: toolConnection, method: "DELETE", id: "spareToolConnection" },
  { name: "let a key propose", module: toolKey, method: "PATCH", id: "toolKey", body: { mayPropose: true } },
  { name: "webhook edit", module: webhook, method: "PATCH", id: "webhook", body: { name: "Taken over" } },
  { name: "webhook signing key", module: webhookSecret, method: "POST", id: "webhook" },
  { name: "webhook test", module: webhookTest, method: "POST", id: "webhook" },
  { name: "webhook send again", module: webhookResend, method: "POST", id: "webhookDelivery" },
  { name: "webhook delete", module: webhook, method: "DELETE", id: "spareWebhook" },
];
