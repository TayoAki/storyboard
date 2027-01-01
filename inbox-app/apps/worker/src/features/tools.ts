import { buildArguments, checkAiValue, toolFields, valueFromEmail, type FieldRequest, type Message, type ModelUsage, type StepValues } from "@app/core";
import {
  appsFromEnv, callDigest, callTool, connectionRow, discover, enqueue, getDefinition, getStep, insertCall, memberMay, saveDiscovery, targetOf, TOOL_JOBS, whyNot, type CallOutcome, type CallRow, type Db, type MailAccount,
} from "@app/db";
import { onMessage, registerAction, registerHandler } from "../hooks";
import { accountEngine, type Engine } from "../pipeline";

/**
 * Connected tools. A rule's `call_tool` action always waits for a person
 * (policy.ts). While it waits, the exact call is worked out once and written
 * down (`prepare`); a database trigger lets the action leave the queue only
 * when a person has approved that text; `sendCall` sends it and no other.
 *
 * What a server says about a tool and what a tool answers are never given to
 * a model. The only thing asked of the AI is to write a value from the user's
 * own words and the email.
 */

/** Checked again before a call when the last good look is older than this, so a tool that changed is noticed. */
const LOOK_AGAIN_MS = 24 * 3_600_000;

registerHandler(TOOL_JOBS.check, async (engine, job) => {
  await checkConnection(engine, String(job.payload.accountId), String(job.payload.connectionId));
});

/** An app is run through Composio, a tool server by itself. */
const appsOf = (engine: Reach) => (engine.apps === undefined ? appsFromEnv() : engine.apps);
const NO_APPS = "Apps are not set up on this server (COMPOSIO_API_KEY is missing).";
type Reach = Pick<Engine, "db" | "apps">;

export async function checkConnection(engine: Reach, accountId: string, id: string): Promise<void> {
  const { db } = engine;
  const row = await connectionRow(db, accountId, id);
  if (!row || row.sample) return;
  let found: Awaited<ReturnType<typeof discover>>;
  try {
    const apps = row.app ? appsOf(engine) : null;
    found = !row.app ? await discover(targetOf(row)) : apps ? await apps.discover({ connectionId: row.id, app: row.app, appAccountId: row.app_account_id }) : { ok: false, error: NO_APPS };
  } catch (error) {
    // The saved key cannot be read. Its message says so and holds nothing secret.
    found = { ok: false, error: error instanceof Error ? error.message : "The server could not be checked." };
  }
  await saveDiscovery(db, row, found);
}

// ---- working out what a rule would send -----------------------------------------

onMessage("tool-calls", async ({ engine, account, message, decisionId }) => {
  if (decisionId) await prepareCalls(engine, account, message, decisionId);
});
registerHandler(TOOL_JOBS.prepare, async (engine, job) => {
  const { accountId, decisionId } = job.payload as { accountId: string; decisionId: string };
  const [row] = await engine.db.query<MailAccount & { message_id: string }>("select m.*, d.message_id from decisions d join mail_accounts m on m.id = d.mail_account_id where d.id = $1 and m.id = $2", [decisionId, accountId]);
  if (row) await prepareCalls(engine, row, await engine.providerFor(row).getMessage(row.message_id), decisionId);
});

/** Safe to repeat: there is one call per action, and only waiting actions are looked at. */
export async function prepareCalls(engine: Engine, account: MailAccount, message: Message, decisionId: string): Promise<void> {
  const { db } = engine;
  const actions = await db.query<{ id: string; params: Record<string, string> }>(
    "select a.id, a.params from actions_log a where a.decision_id = $1 and a.type = 'call_tool' and a.status = 'awaiting_approval' and not exists (select 1 from tool_calls c where c.action_id = a.id) order by a.position", [decisionId]);
  for (const action of actions) {
    const say = (reason: string) => db.query("update actions_log set policy_reason = $2 where id = $1 and status = 'awaiting_approval'", [action.id, reason]);
    const step = action.params.toolId ? await getStep(db, account.id, action.params.toolId) : null;
    if (!step) {
      await say("The saved tool step this rule names no longer exists, so nothing can be sent. Reject this, and choose another step in the rule.");
      continue;
    }
    const { tool, connection } = (await getDefinition(db, account.id, step.toolId))!;
    const filled = await fillValues(engine, account, message, tool.inputSchema, step.values);
    const built = buildArguments(tool.inputSchema, filled.values);
    const problems = [...filled.problems, ...(built.ok ? [] : built.problems.filter(() => filled.problems.length === 0))];
    if (tool.state !== "allowed") problems.unshift(tool.state === "gone" ? "The server no longer has this tool." : tool.state === "changed" ? "The server has changed what it says about this tool. Look at it and allow it again." : "You do not allow this tool.");
    const id = await insertCall(db, {
      accountId: account.id, connection, tool, argumentsText: built.ok ? built.text : JSON.stringify(filled.values), actionId: action.id, stepId: step.id, aiFields: filled.byAi, usage: filled.usage, ...(problems.length ? { problem: problems.join(" ") } : {}),
    });
    if (id) await say(problems.length ? `Nothing can be sent to “${connection.name}”: ${problems.join(" ")}` : `Would send to “${connection.name}” (${connection.host}), tool ${tool.name}. Read what would be sent and approve it under Connected tools, Waiting.`);
  }
}

type Filled = { values: Record<string, string>; byAi: string[]; problems: string[]; usage?: ModelUsage };
async function fillValues(engine: Engine, account: MailAccount, message: Message, schema: unknown, from: StepValues): Promise<Filled> {
  const { fields } = toolFields(schema);
  const result: Filled = { values: {}, byAi: [], problems: [] };
  const wanted: { name: string; request: FieldRequest }[] = [];
  for (const [name, value] of Object.entries(from)) {
    if (value.source === "fixed") result.values[name] = value.text ?? "";
    else if (value.source !== "ai") {
      const text = valueFromEmail(value.source, message) ?? "";
      const max = fields.find((field) => field.name === name)?.maxLength;
      result.values[name] = max ? [...text].slice(0, max).join("") : text;
    } else {
      const field = fields.find((entry) => entry.name === name);
      // The instruction is the user's own. The server's description of the field is not passed on.
      if (field) wanted.push({ name, request: { key: `v${wanted.length + 1}`, kind: field.choices ? "label" : "note", instruction: value.text ?? "", ...(field.choices ? { allowed: field.choices } : {}) } });
    }
  }
  if (wanted.length === 0) return result;
  const { planner, overBudgetWhy } = await accountEngine(engine, account.id);
  let answers: Record<string, string | null> = {};
  let problem = overBudgetWhy ? `${overBudgetWhy}, so the AI wrote nothing.` : planner.fillFields ? undefined : "The AI is not available on this server.";
  if (!problem) {
    try {
      const answer = await planner.fillFields!(message, wanted.map((entry) => entry.request));
      answers = answer.values;
      result.usage = answer.usage;
      problem = answer.problem;
    } catch (error) {
      console.error("[tools] fill", error instanceof Error ? error.message : error);
      problem = "The AI could not be asked.";
    }
  }
  if (problem) return { ...result, problems: [problem] };
  for (const { name, request } of wanted) {
    const checked = checkAiValue(fields.find((field) => field.name === name)!, answers[request.key]);
    if (checked.ok) {
      result.values[name] = checked.text;
      result.byAi.push(name);
    } else result.problems.push(checked.problem);
  }
  return result;
}

// ---- sending what was approved -----------------------------------------------------

registerAction("call_tool", {
  async run({ engine, account, actionId }) {
    const [call] = await engine.db.query<CallRow>("select * from tool_calls where action_id = $1 and mail_account_id = $2", [actionId, account.id]);
    if (!call) throw new Error("What to send was never worked out, so nothing was sent.");
    const done = await sendCall(engine, call);
    if (done.outcome === "done") return { result: { callId: call.id } };
    const what = done.outcome === "unknown" ? "The tool may or may not have run" : done.outcome === "tool_error" ? "The tool ran and reported a problem" : "The tool did not run";
    throw new Error(`${what}. ${done.error ?? ""} The call is under Connected tools, Calls.`.replace("  ", " "));
  },
});

registerHandler(TOOL_JOBS.call, async (engine, job) => {
  const { accountId, callId, userId } = job.payload as { accountId: string; callId: string; userId?: string | null };
  const [call] = await engine.db.query<CallRow>("select * from tool_calls where id = $1 and mail_account_id = $2 and action_id is null", [callId, accountId]);
  if (!call) return;
  if (call.status === "sending") return void (await finish(engine.db, call.id, { outcome: "unknown", text: null, error: "The app stopped while it was sending. It was not sent again, because the tool may already have run.", httpStatus: null, ms: 0 }));
  if (call.status !== "approved") return;
  if (userId && !(await memberMay(engine.db, userId, accountId, "send"))) return void (await finish(engine.db, call.id, { outcome: "failed", text: null, error: "It was not sent: the person who approved it can no longer send from this mailbox.", httpStatus: null, ms: 0 }));
  await sendCall(engine, call);
});

/**
 * Send one approved call, once. Everything that was true when it was approved
 * is checked again, and the digest is worked out anew from the very fields
 * that are about to be sent.
 */
export async function sendCall(engine: Reach, call: CallRow): Promise<CallOutcome> {
  const { db } = engine;
  const refuse = async (error: string): Promise<CallOutcome> => {
    const outcome: CallOutcome = { outcome: "failed", text: null, error, httpStatus: null, ms: 0 };
    await finish(db, call.id, outcome);
    return outcome;
  };
  const same = call.approved_digest !== null && call.approved_digest === call.digest
    && call.digest === callDigest({ connectionId: call.connection_id ?? "", url: call.url, toolName: call.tool_name, toolFingerprint: call.tool_fingerprint, argumentsText: call.arguments_text });
  if (!same || call.sample) return refuse("This is not what was approved, so nothing was sent.");
  let connection = call.connection_id ? await connectionRow(db, call.mail_account_id, call.connection_id) : null;
  if (connection && connection.status !== "paused" && (!connection.last_ok_at || Date.now() - connection.last_ok_at.getTime() > LOOK_AGAIN_MS)) {
    // An app's list is long and Composio's own: it is looked at again beside this call, not before it.
    if (connection.app) await enqueue(db, { type: TOOL_JOBS.check, key: `${TOOL_JOBS.check}:${connection.id}:${new Date().toISOString().slice(0, 13)}`, payload: { accountId: call.mail_account_id, connectionId: connection.id }, maxAttempts: 2 });
    else await checkConnection(engine, call.mail_account_id, connection.id);
    connection = await connectionRow(db, call.mail_account_id, connection.id);
  }
  const problem = await whyNot(db, call);
  if (problem || !connection?.protocol) return refuse(problem ?? "The server has not been checked yet.");
  const apps = connection.app ? appsOf(engine) : null;
  if (connection.app && !apps) return refuse(NO_APPS);
  let target: ReturnType<typeof targetOf>;
  try {
    target = targetOf(connection);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : "The saved key could not be read.");
  }
  // Claimed first. A person may ask for one that failed to be sent again; the caller has made sure nobody else is sending it.
  const [mine] = await db.query("update tool_calls set status = 'sending', attempts = attempts + 1, error = null where id = $1 and status in ('approved', 'failed', 'tool_error', 'unknown', 'sending') and approved_digest = $2 returning id", [call.id, call.digest]);
  if (!mine) return { outcome: "failed", text: null, error: "It was no longer waiting to be sent.", httpStatus: null, ms: 0 };
  const [tool] = await db.query<{ input_schema: unknown; version: string | null }>("select input_schema, version from tool_definitions where id = $1", [call.tool_id]);
  const outcome = apps
    ? await apps.run({ connectionId: connection.id, app: connection.app!, appAccountId: connection.app_account_id }, { name: call.tool_name, argumentsText: call.arguments_text, version: tool?.version ?? null })
    : await callTool(target, connection.protocol, { name: call.tool_name, argumentsText: call.arguments_text, schema: tool?.input_schema });
  await finish(db, call.id, outcome);
  return outcome;
}

async function finish(db: Db, id: string, { outcome, text, error, httpStatus, ms }: CallOutcome): Promise<void> {
  await db.query("update tool_calls set status = $2, result_text = $3, error = $4, http_status = $5, duration_ms = $6, finished_at = now() where id = $1", [id, outcome, text, error, httpStatus, ms]);
}
