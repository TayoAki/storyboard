import { randomUUID } from "node:crypto";
import { createApiKey, createFact, createSandboxStore, createSavedReply, exportAccountData, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as undoAction from "@/app/api/actions/[id]/undo/route";
import * as decideApproval from "@/app/api/approvals/[id]/route";
import * as ruleDraft from "@/app/api/assistant/drafts/[id]/route";
import * as proposal from "@/app/api/assistant/proposals/[id]/route";
import * as threadMessages from "@/app/api/assistant/threads/[id]/messages/route";
import * as thread from "@/app/api/assistant/threads/[id]/route";
import * as threads from "@/app/api/assistant/threads/route";
import * as fact from "@/app/api/drafting/facts/[id]/route";
import * as facts from "@/app/api/drafting/facts/route";
import * as tryDraft from "@/app/api/drafting/playground/[id]/route";
import * as copyReply from "@/app/api/drafting/snippets/[id]/duplicate/route";
import * as savedReply from "@/app/api/drafting/snippets/[id]/route";
import * as savedReplyUsed from "@/app/api/drafting/snippets/[id]/used/route";
import * as snippets from "@/app/api/drafting/snippets/route";
import * as styleRun from "@/app/api/drafting/style/[id]/route";
import * as undoDecision from "@/app/api/decisions/[id]/undo-all/route";
import * as cleanupPreset from "@/app/api/cleanup/presets/[id]/route";
import * as cleanupRunItems from "@/app/api/cleanup/runs/[id]/items/route";
import * as cleanupRun from "@/app/api/cleanup/runs/[id]/route";
import * as cancelCleanupScan from "@/app/api/cleanup/scans/[id]/cancel/route";
import * as cleanupMatches from "@/app/api/cleanup/scans/[id]/matches/route";
import * as cleanupScan from "@/app/api/cleanup/scans/[id]/route";
import * as keyRequests from "@/app/api/developers/keys/[id]/requests/route";
import * as rotateKey from "@/app/api/developers/keys/[id]/rotate/route";
import * as key from "@/app/api/developers/keys/[id]/route";
import * as keys from "@/app/api/developers/keys/route";
import * as sendDigest from "@/app/api/digest/[id]/send-now/route";
import * as digest from "@/app/api/digest/[id]/route";
import * as evalExport from "@/app/api/evals/[id]/export/route";
import * as evalRun from "@/app/api/evals/[id]/route";
import * as resolveFailure from "@/app/api/failures/actions/[id]/resolve/route";
import * as retryFailure from "@/app/api/failures/actions/[id]/retry/route";
import * as reportGoal from "@/app/api/reports/goals/[id]/route";
import * as savedReport from "@/app/api/reports/saved/[id]/route";
import * as sendSavedReport from "@/app/api/reports/saved/[id]/send-now/route";
import * as retryJob from "@/app/api/failures/jobs/[id]/retry/route";
import * as backfill from "@/app/api/lab/runs/[id]/backfill/route";
import * as labRun from "@/app/api/lab/runs/[id]/route";
import * as labRuns from "@/app/api/lab/runs/route";
import * as channel from "@/app/api/channels/[id]/route";
import * as channelLink from "@/app/api/channels/[id]/link/route";
import * as channelRules from "@/app/api/channels/[id]/rules/route";
import * as channelTest from "@/app/api/channels/[id]/test/route";
import * as cancelNotification from "@/app/api/notifications/[id]/cancel/route";
import * as restoreDraft from "@/app/api/replies/drafts/[id]/restore/route";
import * as cancelCategoryRun from "@/app/api/categories/runs/[id]/cancel/route";
import * as categoryRun from "@/app/api/categories/runs/[id]/route";
import * as category from "@/app/api/categories/[id]/route";
import * as coldAllowed from "@/app/api/cold-email/allowed/[id]/route";
import * as coldResult from "@/app/api/cold-email/results/[id]/route";
import * as cancelSend from "@/app/api/mail/compose/sends/[id]/cancel/route";
import * as rescheduleSend from "@/app/api/mail/compose/sends/[id]/reschedule/route";
import * as resolveSend from "@/app/api/mail/compose/sends/[id]/resolve/route";
import * as outboxItem from "@/app/api/mail/compose/sends/[id]/route";
import * as batchUndo from "@/app/api/mail/batches/[id]/undo/route";
import * as mailBatch from "@/app/api/mail/batches/[id]/route";
import * as mailThread from "@/app/api/mail/threads/[id]/route";
import * as composeSend from "@/app/api/mail/compose/send/route";
import * as mailDraft from "@/app/api/mail/drafts/[draftId]/route";
import * as draftSave from "@/app/api/mail/drafts/saves/[batchId]/route";
import * as pattern from "@/app/api/patterns/[id]/route";
import * as followUp from "@/app/api/replies/follow-ups/[id]/route";
import * as startFollowUp from "@/app/api/replies/threads/[id]/follow-up/route";
import * as replyThread from "@/app/api/replies/threads/[id]/route";
import * as duplicateRule from "@/app/api/rules/[id]/duplicate/route";
import * as rule from "@/app/api/rules/[id]/route";
import * as restoreVersion from "@/app/api/rules/[id]/versions/[version]/restore/route";
import * as restoreDeleted from "@/app/api/rules/deleted/[id]/restore/route";
import * as ruleSet from "@/app/api/rules/sets/[id]/route";
import * as undoArchive from "@/app/api/senders/archive/[id]/undo/route";
import * as sender from "@/app/api/senders/[id]/route";
import * as senders from "@/app/api/senders/route";
import { addLibraryFile, attachToSandboxMessage, saveUpload } from "@app/db";
import * as libraryDownload from "@/app/api/files/[id]/download/route";
import * as libraryRules from "@/app/api/files/[id]/rules/route";
import * as libraryFile from "@/app/api/files/[id]/route";
import * as actOnMail from "@/app/api/ingest/sandbox/act/route";
import * as learningItem from "@/app/api/learning/items/[id]/route";
import * as attachment from "@/app/api/mail/attachments/[messageId]/[attachmentId]/route";
import * as draftFiles from "@/app/api/mail/draft-files/[draftId]/route";
import * as upload from "@/app/api/mail/uploads/[id]/route";
import { CALENDAR_ATTEMPTS, calendarFixtures } from "./calendar-fixtures";
import { MEETING_ATTEMPTS, meetingFixtures } from "./meetings-attempts";
import { TEAM_ATTEMPTS, teamFixtures } from "./team-attempts";
import { ACCOUNT, OTHER, OWNER, VALID_RULE, addAction, addRule, call, reset, setupDb } from "./helpers";

/**
 * Every route that takes an id, called by a second signed-in person with the
 * FIRST person's id: the answer must be exactly the one an invented id gets
 * (so it does not even say the thing exists) and nothing may change. Then the
 * owner makes the same call, which must work: that shows the refusal was about
 * who asked, not a mistake in the test's data.
 */

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

/** Inserts a row, filling required columns the test does not care about. Returns its id. */
async function put(table: string, values: Record<string, unknown>): Promise<string> {
  const row: Record<string, unknown> = { ...values };
  const required = await db.query<{ column_name: string; data_type: string }>(
    "select column_name, data_type from information_schema.columns where table_schema = current_schema() and table_name = $1 and is_nullable = 'NO' and column_default is null", [table]);
  for (const { column_name: name, data_type: type } of required) {
    if (name in row) continue;
    row[name] = name === "id" ? `${table}_${randomUUID()}` : type === "jsonb" ? "{}" : type === "boolean" ? false : type.startsWith("timestamp") ? new Date() : /int|numeric|double|real/.test(type) ? 1 : type === "ARRAY" ? [] : "x";
  }
  const names = Object.keys(row);
  const [made] = await db.query(`insert into ${table} (${names.map((name) => `"${name}"`).join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, Object.values(row));
  return String(made.id ?? made.send_id);
}

const soon = () => new Date(Date.now() + 3 * 60 * 60 * 1000);

/** One of everything, all belonging to the first person's mailbox. */
async function fixtures() {
  const mine = { mail_account_id: ACCOUNT };
  const ruleId = await addRule(db, ACCOUNT, "Private rule");
  const deletedRule = await addRule(db, ACCOUNT, "Private deleted rule");
  await db.query("delete from rules where id = $1", [deletedRule]);
  const waiting = await addAction(db, ACCOUNT);
  await addRule(db, ACCOUNT, "Private rule for a channel", { id: "rule_for_channel" });
  const channelOf = (kind: string, name: string) => put("notify_channels", { ...mine, kind, name, status: "active" });
  const slack = await channelOf("slack", "Private Slack");
  const applied = await addAction(db, ACCOUNT, { status: "applied", inverse: { op: "unarchive", messageId: "m1" } });
  const failed = await addAction(db, ACCOUNT, { status: "failed" });
  const unknown = await addAction(db, ACCOUNT, { status: "unknown", type: "reply", tier: 2 });
  const [job] = await db.query("insert into jobs (type, key, payload, status, attempts, max_attempts) values ('process-message', 'k1', $1, 'dead', 5, 5) returning id", [JSON.stringify({ accountId: ACCOUNT, messageId: "m1" })]);
  const run = await put("lab_runs", { ...mine, kind: "recent", status: "done" });
  const chat = await put("assistant_threads", { ...mine, title: "Private chat" });
  const message = await put("assistant_messages", { thread_id: chat, role: "assistant", content: "Private answer", status: "done" });
  const senderId = await put("senders", { ...mine, email: "secret@supplier.test", domain: "supplier.test" });
  const waitingOn = (threadId: string) => put("reply_threads", { ...mine, thread_id: threadId, state: "waiting", subject: "Private conversation", contact_email: "dana@acme.test", last_outbound_message_id: "m9" });
  const conversation = await waitingOn("t1");
  const draftId = "draft_private";
  await createSandboxStore(db, ACCOUNT).insert({
    id: draftId, threadId: "t_draft", kind: "draft", fromName: null, fromEmail: OWNER, toEmail: "dana@acme.test", toEmails: ["dana@acme.test"], cc: [], subject: "Private draft", body: "Private words", labels: [],
    archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
  });
  const send = async (status: string, draft: string) => {
    const id = await put("mailbox_batches", { ...mine, kind: "send_draft", status, draft_id: draft, send_after: soon() });
    await put("compose_sends", { ...mine, send_id: id, draft_id: draft, subject: "Private send" });
    return id;
  };
  const cleanupCriteria = JSON.stringify({ scope: "inbox", mode: "all", conditions: [{ kind: "from", value: "secret@supplier.test" }], excludeStarred: true, excludeReplied: true, safetyDays: 7 });
  const cleanup = { ...mine, criteria: cleanupCriteria, action: JSON.stringify({ kind: "archive" }) };
  const cleanupRunId = await put("cleanup_runs", { ...cleanup, status: "running", total: 1 });
  await put("cleanup_run_items", { run_id: cleanupRunId, position: 0, thread_id: "t_c", sender: "secret@supplier.test", subject: "Private cleanup" });
  return {
    ruleId, deletedRule, ruleSet: await put("rule_sets", { ...mine, name: "Private set", enabled: true }), waiting: waiting.actionId, applied: applied.actionId, appliedDecision: applied.decisionId, failed: failed.actionId, unknown: unknown.actionId, job: String(job.id), run, chat, senderId, conversation, draftId,
    ruleDraft: await put("rule_drafts", { ...mine, request: "Private request", status: "ready" }),
    proposal: await put("assistant_proposals", { message_id: message, status: "open" }),
    pattern: await put("sender_patterns", { ...mine, rule_id: ruleId, field: "from", value: "secret@supplier.test" }),
    followUp: await put("reply_followups", { ...mine, reply_thread_id: await waitingOn("t2"), status: "drafted", inverse: { op: "delete_draft", draftId: "d1" } }),
    archive: await put("sender_archive_batches", { ...mine, status: "done" }),
    key: (await createApiKey(db, ACCOUNT, { name: "Private key", scopes: ["read"] })).key.id,
    spareKey: (await createApiKey(db, ACCOUNT, { name: "Private spare key", scopes: ["read"] })).key.id,
    scheduled: await send("queued", draftId),
    toCancel: await send("queued", "draft_other"), // rescheduling replaces a send, so cancelling gets its own
    unresolved: await send("unknown", "draft_third"),
    cleanupRun: cleanupRunId,
    cleanupScan: await put("cleanup_scans", { ...cleanup, status: "scanning", scan_cap: 10 }),
    cleanupPreset: await put("cleanup_presets", { ...cleanup, name: "Private cleanup" }),
    channel: slack,
    telegram: await channelOf("telegram", "Private Telegram"),
    spareChannel: await channelOf("slack", "Private spare Slack"),
    notification: await put("notifications", { ...mine, channel_id: slack, kind: "rule", content: JSON.stringify({ title: "Private news" }) }),
    keptDraft: await put("ai_drafts", { ...mine, source: "rule", status: "deleted", subject: "Private subject", kept_body: "Private words", kept_to: ["dana@acme.test"], kept_until: soon() }),
    digest: await put("digest_definitions", { ...mine, name: "Private digest" }),
    category: await put("sender_categories", { ...mine, name: "Private category" }),
    goal: await put("report_goals", { ...mine, kind: "inbox_below", name: "Private goal", target_count: 5 }),
    savedReport: await reportsOn(put("saved_reports", { ...mine, name: "Private report", period: "last_30", sections: ["volume"] })),
    categoryRun: await put("category_runs", { ...mine, scope: "selected", status: "running" }),
    coldResult: await put("cold_email_checks", { ...mine, sender_email: "secret@supplier.test", subject: "Private pitch", verdict: "cold" }),
    coldAllowed: await put("cold_email_allowed", { ...mine, email: "allowed@supplier.test", source: "added" }),
    savedReply: (await createSavedReply(db, ACCOUNT, { title: "Private reply", body: "Private words" })).id,
    archivedReply: await put("saved_replies", { ...mine, title: "Private old reply", archived_at: new Date() }),
    fact: (await createFact(db, ACCOUNT, { title: "Private fact", body: "Private price" })).id,
    tryDraft: await put("drafting_playground_runs", { ...mine, status: "ready", with_profile: "Private draft" }),
    styleRun: await put("style_learning_runs", { ...mine, status: "ready", description: "Private style" }),
    evalRun: await put("eval_runs", { ...mine, suite: "reply", model: "Private model", status: "ready", total: 5 }),
    mailThread: "t_draft",
    batch: await put("mailbox_batches", { ...mine, kind: "ops", status: "done", label: "Private change" }),
    save: await put("mailbox_batches", { ...mine, kind: "save_draft", status: "queued" }),
    ...(await fileAndLearningFixtures(ruleId)), ...(await calendarFixtures(put, ACCOUNT)), ...(await teamFixtures(db)), ...(await meetingFixtures(put, ACCOUNT)),
  };
}

/** Files, attachments and something the app could learn, all the first person's. */
async function fileAndLearningFixtures(ruleId: string) {
  const content = Buffer.from("Private content");
  const file = await addLibraryFile(db, { accountId: ACCOUNT, name: "Private file.pdf", type: "application/pdf", content });
  const held = await saveUpload(db, { accountId: ACCOUNT, composerId: "private-composer", name: "Private upload.pdf", type: "application/pdf", content });
  const { messageId } = await addAction(db, ACCOUNT, { status: "skipped" });
  await attachToSandboxMessage(db, ACCOUNT, messageId, [{ id: "att_0", name: "Private attachment.pdf", type: "application/pdf", content }]);
  const draftWithFiles = "draft_with_files";
  await createSandboxStore(db, ACCOUNT).insert({
    id: draftWithFiles, threadId: "t_files", kind: "draft", fromName: null, fromEmail: OWNER, toEmail: "dana@acme.test", subject: "Private files", body: "x", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
  });
  const learning = await put("learning_items", { mail_account_id: ACCOUNT, kind: "rule", rule_id: ruleId, sender_email: "taught@supplier.test", exclude: true });
  for (const thread of ["l1", "l2"]) await put("mailbox_changes", { mail_account_id: ACCOUNT, position: "1", message_id: thread, thread_id: thread, op: "unarchive", made_by: "user", note: "Private note", item_id: learning, counts: true });
  if (!file.ok || !held.ok) throw new Error("The fixtures could not be made");
  return { file: file.id, upload: held.upload.id, attached: messageId, draftWithFiles, learning };
}

/** Reports have to be on before a report can be sent. */
const reportsOn = <T>(made: Promise<T>): Promise<T> =>
  db.query("insert into report_state (mail_account_id, caught_up_at) values ($1, now()) on conflict do nothing", [ACCOUNT]).then(() => made);
type Ids = Awaited<ReturnType<typeof fixtures>>;
type Attempt = { name: string; module: object; method: string; id: keyof Ids; param?: string; /** Further route parameters. */ params?: Record<string, string>; body?: unknown };
const EDIT = { ...VALID_RULE, name: "Taken over" };
const DIGEST = { name: "Taken over", enabled: true, sendTime: "09:00", weekdays: [1], timezone: "UTC", sections: ["items"], sendWhenEmpty: false, ruleScope: "all", ruleIds: [] };
// Reads and refusable changes first, deletions last, so the owner's turn still finds each thing.
const ATTEMPTS: Attempt[] = [
  ...CALENDAR_ATTEMPTS, { name: "rule", module: rule, method: "GET", id: "ruleId" },
  { name: "rule replace", module: rule, method: "PUT", id: "ruleId", body: EDIT },
  { name: "rule switch", module: rule, method: "PATCH", id: "ruleId", body: { enabled: false } },
  { name: "restore a version of a rule", module: restoreVersion, method: "POST", id: "ruleId", params: { version: "1" } },
  { name: "bring back a deleted rule", module: restoreDeleted, method: "POST", id: "deletedRule" },
  { name: "rule set", module: ruleSet, method: "GET", id: "ruleSet" },
  { name: "rule set replace", module: ruleSet, method: "PUT", id: "ruleSet", body: { name: "Taken over", ruleIds: [] } },
  { name: "rule set switch", module: ruleSet, method: "PATCH", id: "ruleSet", body: { enabled: false } },
  { name: "rule copy", module: duplicateRule, method: "POST", id: "ruleId" },
  { name: "approve", module: decideApproval, method: "POST", id: "waiting", body: { decision: "approve" } },
  { name: "undo", module: undoAction, method: "POST", id: "applied" },
  { name: "undo a decision", module: undoDecision, method: "POST", id: "appliedDecision" },
  { name: "retry a failure", module: retryFailure, method: "POST", id: "failed" },
  { name: "settle an unknown send", module: resolveFailure, method: "POST", id: "unknown", body: { checked: true, resolution: "was_sent" } },
  { name: "retry a job", module: retryJob, method: "POST", id: "job" },
  { name: "test run", module: labRun, method: "GET", id: "run" },
  { name: "test run backfill", module: backfill, method: "POST", id: "run" },
  { name: "rule draft", module: ruleDraft, method: "GET", id: "ruleDraft" },
  { name: "rule draft outcome", module: ruleDraft, method: "PATCH", id: "ruleDraft", body: { outcome: "discarded" } },
  { name: "proposal", module: proposal, method: "PATCH", id: "proposal", body: { status: "dismissed" } },
  { name: "conversation with the assistant", module: thread, method: "GET", id: "chat" },
  { name: "rename that conversation", module: thread, method: "PATCH", id: "chat", body: { title: "Taken over" } },
  { name: "write in that conversation", module: threadMessages, method: "POST", id: "chat", body: { content: "Hello" } },
  { name: "sender", module: sender, method: "GET", id: "senderId" },
  { name: "undo a bulk archive", module: undoArchive, method: "POST", id: "archive" },
  { name: "start a follow-up", module: startFollowUp, method: "POST", id: "conversation" },
  { name: "reply thread", module: replyThread, method: "POST", id: "conversation", body: { action: "done" } },
  { name: "follow-up", module: followUp, method: "POST", id: "followUp", body: { action: "undo" } },
  { name: "API key requests", module: keyRequests, method: "GET", id: "key" },
  { name: "API key rename", module: key, method: "PATCH", id: "key", body: { name: "Taken over" } },
  { name: "API key rotate", module: rotateKey, method: "POST", id: "key" },
  { name: "API key revoke", module: key, method: "DELETE", id: "spareKey" },
  { name: "outbox item", module: outboxItem, method: "GET", id: "scheduled" },
  { name: "reschedule a send", module: rescheduleSend, method: "POST", id: "scheduled", body: { sendAt: soon().toISOString() } },
  { name: "cancel a send", module: cancelSend, method: "POST", id: "toCancel" },
  { name: "settle a composed send", module: resolveSend, method: "POST", id: "unresolved", body: { outcome: "sent" } },
  { name: "draft save progress", module: draftSave, method: "GET", id: "save", param: "batchId" },
  { name: "channel", module: channel, method: "GET", id: "channel" },
  { name: "channel change", module: channel, method: "PATCH", id: "channel", body: { name: "Taken over" } },
  { name: "channel test message", module: channelTest, method: "POST", id: "channel" },
  { name: "channel link code", module: channelLink, method: "POST", id: "telegram", body: { action: "new_code" } },
  { name: "channel in a rule", module: channelRules, method: "PUT", id: "channel", body: { ruleId: "rule_for_channel", on: true } },
  { name: "remove a channel", module: channel, method: "DELETE", id: "spareChannel" },
  { name: "cancel a notification", module: cancelNotification, method: "POST", id: "notification" },
  { name: "put a deleted draft back", module: restoreDraft, method: "POST", id: "keptDraft" },
  { name: "digest settings", module: digest, method: "PUT", id: "digest", body: DIGEST },
  { name: "digest switch", module: digest, method: "PATCH", id: "digest", body: { enabled: true } },
  { name: "send a digest now", module: sendDigest, method: "POST", id: "digest" },
  { name: "delete the digest", module: digest, method: "DELETE", id: "digest" },
  { name: "saved reply", module: savedReply, method: "GET", id: "savedReply" },
  { name: "saved reply edit", module: savedReply, method: "PUT", id: "savedReply", body: { title: "Taken over", body: "x" } },
  { name: "saved reply copy", module: copyReply, method: "POST", id: "savedReply" },
  { name: "saved reply use", module: savedReplyUsed, method: "POST", id: "savedReply" },
  { name: "saved reply archive", module: savedReply, method: "PATCH", id: "savedReply", body: { archived: true } },
  { name: "saved reply delete", module: savedReply, method: "DELETE", id: "archivedReply" },
  { name: "fact edit", module: fact, method: "PUT", id: "fact", body: { title: "Taken over", body: "x" } },
  { name: "fact delete", module: fact, method: "DELETE", id: "fact" },
  { name: "trial draft", module: tryDraft, method: "GET", id: "tryDraft" },
  { name: "style run", module: styleRun, method: "GET", id: "styleRun" },
  { name: "style run decision", module: styleRun, method: "PATCH", id: "styleRun", body: { outcome: "accepted", description: "Taken over" } },
  { name: "mail conversation", module: mailThread, method: "GET", id: "mailThread" },
  { name: "mail change", module: mailBatch, method: "GET", id: "batch" },
  { name: "undo a mail change", module: batchUndo, method: "POST", id: "batch" },
  { name: "cleanup preview", module: cleanupScan, method: "GET", id: "cleanupScan" },
  { name: "cleanup preview list", module: cleanupMatches, method: "GET", id: "cleanupScan" },
  { name: "stop a cleanup preview", module: cancelCleanupScan, method: "POST", id: "cleanupScan" },
  { name: "cleanup run", module: cleanupRun, method: "GET", id: "cleanupRun" },
  { name: "cleanup run list", module: cleanupRunItems, method: "GET", id: "cleanupRun" },
  { name: "pause a cleanup", module: cleanupRun, method: "POST", id: "cleanupRun", body: { do: "pause" } },
  { name: "saved cleanup", module: cleanupPreset, method: "PATCH", id: "cleanupPreset", body: { name: "Taken over", schedule: "weekly" } },
  { name: "delete a saved cleanup", module: cleanupPreset, method: "DELETE", id: "cleanupPreset" },
  { name: "evaluation", module: evalRun, method: "GET", id: "evalRun" },
  { name: "evaluation download", module: evalExport, method: "GET", id: "evalRun" },
  { name: "start an evaluation", module: evalRun, method: "POST", id: "evalRun", body: { action: "start" } },
  { name: "stop an evaluation", module: evalRun, method: "POST", id: "evalRun", body: { action: "cancel" } },
  { name: "delete an evaluation", module: evalRun, method: "DELETE", id: "evalRun" },
  { name: "pattern", module: pattern, method: "DELETE", id: "pattern" },
  { name: "category", module: category, method: "GET", id: "category" },
  { name: "category edit", module: category, method: "PATCH", id: "category", body: { name: "Taken over" } },
  { name: "category run", module: categoryRun, method: "GET", id: "categoryRun" },
  { name: "cancel a category run", module: cancelCategoryRun, method: "POST", id: "categoryRun" },
  { name: "cold-email result", module: coldResult, method: "GET", id: "coldResult" },
  { name: "correct a cold-email result", module: coldResult, method: "POST", id: "coldResult", body: { cold: false } },
  { name: "judge a sender again", module: coldAllowed, method: "DELETE", id: "coldAllowed" },
  { name: "attachment", module: attachment, method: "GET", id: "attached", param: "messageId", params: { attachmentId: "att_0" } },
  { name: "files on a draft", module: draftFiles, method: "GET", id: "draftWithFiles", param: "draftId" },
  { name: "change the files on a draft", module: draftFiles, method: "PUT", id: "draftWithFiles", param: "draftId", body: { keep: [] } },
  { name: "remove an upload", module: upload, method: "DELETE", id: "upload" },
  { name: "library file", module: libraryDownload, method: "GET", id: "file" },
  { name: "library file edit", module: libraryFile, method: "PATCH", id: "file", body: { note: "Taken over" } },
  { name: "library file rules", module: libraryRules, method: "PUT", id: "file", body: { ruleIds: [] } },
  { name: "library file delete", module: libraryFile, method: "DELETE", id: "file" },
  { name: "learn a suggestion", module: learningItem, method: "POST", id: "learning", body: { decision: "accept" } },
  { name: "undo something learned", module: learningItem, method: "POST", id: "learning", body: { decision: "undo" } },
  ...TEAM_ATTEMPTS, ...MEETING_ATTEMPTS,
  { name: "delete the category", module: category, method: "DELETE", id: "category" },
  { name: "delete that conversation", module: thread, method: "DELETE", id: "chat" },
  { name: "delete the test run", module: labRun, method: "DELETE", id: "run" },
  { name: "delete the rule set", module: ruleSet, method: "DELETE", id: "ruleSet" },
  { name: "report goal replace", module: reportGoal, method: "PUT", id: "goal", body: { kind: "inbox_below", name: "Taken over", targetCount: 1 } },
  { name: "delete a report goal", module: reportGoal, method: "DELETE", id: "goal" },
  { name: "email a saved report", module: sendSavedReport, method: "POST", id: "savedReport" },
  { name: "saved report replace", module: savedReport, method: "PUT", id: "savedReport", body: { name: "Taken over", period: "last_7", sections: ["volume"], schedule: { every: "off", weekday: 1, monthDay: 1, time: "08:00" } } },
  { name: "delete a saved report", module: savedReport, method: "DELETE", id: "savedReport" },
  { name: "delete the rule", module: rule, method: "DELETE", id: "ruleId" },
];

/** Everything stored for the first person's mailbox, for a before-and-after comparison. */
const snapshot = async () => {
  const { exportedAt: _when, ...data } = (await exportAccountData(db, ACCOUNT))!;
  return JSON.stringify(data);
};

describe("another person's ids", () => {
  it("are treated like invented ones on every route that takes one, and nothing changes; the owner's same call works", async () => {
    const ids = await fixtures();
    const run = (attempt: Attempt, as: "web" | "other" | "nobody", id: string = ids[attempt.id]) =>
      call((attempt.module as Record<string, any>)[attempt.method], { as, method: attempt.method, params: { ...attempt.params, [attempt.param ?? "id"]: id }, body: attempt.body });

    const before = await snapshot();
    const reached: string[] = [];
    for (const attempt of ATTEMPTS) {
      const answer = await run(attempt, "other");
      const invented = await run(attempt, "other", attempt.id === "job" ? "999999999" : "invented");
      if (![404, 409].includes(answer.status) || answer.status !== invented.status || answer.text !== invented.text) reached.push(`${attempt.name}: ${answer.status} ${answer.text.slice(0, 160)}`);
      if (/Private|supplier/.test(answer.text)) reached.push(`${attempt.name}: the answer shows the first person's data`);
      const signedOut = await run(attempt, "nobody");
      if (signedOut.status !== 401) reached.push(`${attempt.name}, signed out: ${signedOut.status}`);
    }
    expect(reached).toEqual([]);
    expect(await snapshot()).toBe(before);

    const broken: string[] = [];
    for (const attempt of ATTEMPTS) {
      const answer = await run(attempt, "web");
      if (answer.status >= 400) broken.push(`${attempt.name}: ${answer.status} ${answer.text.slice(0, 160)}`);
    }
    expect(broken).toEqual([]);
  });

  it("a draft of the first person cannot be sent or thrown away by the second", async () => {
    const { draftId } = await fixtures();
    const before = await snapshot();
    const body = { draftId, to: ["dana@acme.test"], cc: [], subject: "Private draft", body: "Private words", acknowledged: [] };
    const sent = await call(composeSend.POST, { as: "other", body });
    expect(sent.status).toBeGreaterThanOrEqual(400);
    expect(sent.text).not.toContain("Private");
    const discarded = await call(mailDraft.DELETE, { as: "other", method: "DELETE", params: { draftId } });
    expect(discarded.text).not.toContain("Private");
    expect(await snapshot()).toBe(before);
    expect(await db.query("select 1 from mailbox_batches where mail_account_id = $1 and kind = 'send_draft'", [OTHER])).toHaveLength(0);
  });

  it("the sandbox's 'own mail program' cannot reach the first person's email", async () => {
    const { attached } = await fixtures();
    const before = await snapshot();
    const answers = [];
    for (const messageId of [attached, "invented"]) answers.push(await call(actOnMail.POST, { as: "other", body: { messageId, op: "archive" } }));
    expect(answers.map((answer) => [answer.status, answer.text])).toEqual([[404, answers[1]!.text], [404, answers[1]!.text]]);
    expect(await snapshot()).toBe(before);
    expect((await call(actOnMail.POST, { body: { messageId: attached, op: "archive" } })).json).toMatchObject({ changed: 1 });
  });

  it("lists show the second person nothing of the first person's", async () => {
    await fixtures();
    for (const [name, list] of Object.entries({ rules: labRuns.GET, keys: keys.GET, threads: threads.GET, senders: senders.GET, snippets: snippets.GET, facts: facts.GET })) {
      const theirs = await call(list, { as: "other" });
      expect(theirs.status, name).toBe(200);
      expect(theirs.text, name).not.toMatch(/Private|supplier/);
    }
    expect((await call(keys.GET)).text).toContain("Private key");
    expect((await call(senders.GET)).text).toContain("supplier");
    expect((await call(threads.GET)).text).toContain("Private chat");
  });

  it("an API key made by the second person opens only their own mailbox", async () => {
    const made = await call(keys.POST, { as: "other", body: { name: "Theirs", scopes: ["read"] } });
    expect(made.status).toBe(200);
    expect(await db.query("select mail_account_id from api_keys")).toEqual([{ mail_account_id: OTHER }]);
  });
});
