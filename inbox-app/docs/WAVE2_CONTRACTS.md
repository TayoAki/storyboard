# Wave 2 contracts

What the foundation work added for feature engineers to build on. Every signature here is copied from the code; if the two ever disagree, the code wins and this file is wrong.

| You need to | Use | Where |
|---|---|---|
| Show mail on a screen | `mailReaderFor(db, account)` | `@app/db` |
| Change conversations by hand, with undo | `requestMailboxOps`, `requestBatchUndo`, `getMailboxBatch` | `@app/db` |
| Save, delete or send a draft the user wrote | `requestSaveDraft`, `requestDeleteDraft`, `requestSendDraft` | `@app/db` |
| Add guidance to reply drafts | `registerDraftContext` | `apps/worker/src/hooks.ts` |
| Run the rules again on mail already seen | `requestReprocess` | `@app/db` |
| Read list and auto-reply headers | `message.headers` | `@app/core` |

**The rule that has not changed:** only `apps/worker` changes a mailbox. The web app reads through `mailReaderFor` and writes by calling a `request…` command, which queues a job. `scripts/check-boundaries.mjs` still fails the build if web code names a provider class.

---

## 1. `Message` fields (`packages/core/src/types.ts`)

All new fields are optional. Absent means "the provider did not report it", never "false".

```ts
type Message = {
  id; threadId; from; to; subject; bodyText; receivedAt; isOutbound; authPass;   // unchanged
  cc?: string[];          // lower-cased addresses
  labels?: string[];      // label names. Inbox, unread and starred are flags, not labels
  isRead?: boolean;
  isArchived?: boolean;   // out of the inbox
  isStarred?: boolean;
  snippet?: string;       // one-line preview
  headers?: MessageHeaders;
};

type MessageHeaders = {
  listUnsubscribe?: { url?: string; mailto?: string; oneClick?: boolean };
  listId?: string;
  precedence?: string;    // lower-cased: "bulk", "list", "junk", "auto_reply"
  autoSubmitted?: string; // lower-cased, no parameters: "auto-replied", "auto-generated", "no"
};
```

- `listUnsubscribe.url` is the first `https` entry of the header, exactly as sent. `http` entries are dropped. It is **not** yet checked: pass it through `unsubscribeHost()` before showing it, or use `findMessageUnsubscribeLink`.
- `listUnsubscribe.mailto` is the first `mailto:` entry with a well-formed address, as the full `mailto:address?query` text. `oneClick` is true when `List-Unsubscribe-Post: List-Unsubscribe=One-Click` was sent.
- `headers` is `undefined` on a message with none of these headers.

Helpers in `@app/core` (pure, no I/O):

```ts
parseMessageHeaders(raw: Iterable<{ name: string; value: string }> | Record<string, string | null | undefined> | null | undefined): MessageHeaders | undefined
parseListUnsubscribe(raw: string | null | undefined): { url?: string; mailto?: string }
isAutoReply(message: Pick<Message, "headers">): boolean   // Auto-Submitted other than "no", or Precedence auto_reply
isListMail(message: Pick<Message, "headers">): boolean    // List-Id, List-Unsubscribe, or Precedence bulk | list | junk
findMessageUnsubscribeLink(message: Pick<Message, "bodyText" | "headers">): { url: string; host: string; source: "header" | "body" } | null
makeSnippet(bodyText: string | null | undefined, max = 140): string
```

`findMessageUnsubscribeLink` returns the header's https link when it passes `unsubscribeHost` (https only, public host name, no credentials, no port); otherwise the body link from `findUnsubscribeLink`; otherwise null. It never returns a mailto.

```ts
const link = findMessageUnsubscribeLink(message);       // senders feature does exactly this
if (isAutoReply(message)) return;                        // an out-of-office note is not an answer
```

**Who fills them in.** The sandbox fills every field. Its messages carry raw headers (`SandboxMessage.headers`, a name-to-value object) which are parsed on read; `POST /api/ingest/sandbox` accepts `cc`, `threadId` and `headers: { listUnsubscribe, listUnsubscribePost, listId, precedence, autoSubmitted }`, and the sandbox form has inputs and two presets for them. The Composio adapter fills them from Gmail's payload headers and `labelIds`; when a response carries no `labelIds`, the four flag fields and `labels` are left undefined.

---

## 2. Mail provider (`packages/mail/src/provider.ts`)

`MailProvider` now extends `MailReader`. Both the sandbox (Postgres and in-memory stores) and the Composio adapter implement all of it.

### Reading: `MailReader`

```ts
interface MailReader {
  getMessage(id: string): Promise<Message>;
  listRecentMessageIds(limit: number): Promise<string[]>;
  listThreads(input: ListThreadsInput): Promise<ThreadPage>;
  getThread(threadId: string): Promise<ThreadDetail>;   // throws when the thread does not exist
  listLabels(): Promise<MailLabel[]>;
  getDraft(draftId: string): Promise<Draft | null>;      // null when deleted or already sent
}

type ThreadView = "inbox" | "archived" | "sent" | "drafts" | "starred" | "all";
type ListThreadsInput = { view: ThreadView; label?: string; query?: string; cursor?: string; limit?: number };
type ThreadPage = { threads: ThreadSummary[]; nextCursor: string | null };
type ThreadSummary = {
  threadId: string; participants: Address[]; subject: string; snippet: string; latestAt: Date;
  messageCount: number; unread: boolean; starred: boolean; labels: string[]; hasDraft: boolean;
};
type ThreadDetail = { threadId: string; subject: string; messages: Message[]; drafts: Draft[] };
type Draft = { draftId: string; threadId: string; inReplyToMessageId: string | null; to: string[]; cc: string[]; subject: string; body: string; updatedAt: Date };
type MailLabel = { name: string; type: "user" | "system" };
```

`listThreads`
- Views: `inbox` = at least one received message in the inbox; `archived` = has received mail, none in the inbox; `sent` = the owner sent a message; `drafts` = has an unsent draft; `starred` = any message starred; `all` = everything.
- Newest first by `latestAt`. `limit` is clamped to 1..100, default 25 (also for 0).
- `cursor`: pass back `nextCursor`. It stays valid when new mail arrives (the sandbox pages by time and thread id; Gmail by its page token). `nextCursor` is null on the last page. The sandbox throws `Invalid cursor` for one it did not issue.
- `label` is a label **name**. `query` is free text: the sandbox does a case-insensitive substring match on subject, sender, recipients and body; Gmail receives it as a Gmail search query.
- `messageCount` counts sent and received messages, not drafts. `participants` leaves out the account owner; on a draft-only thread it holds the draft's recipients. `subject` and `snippet` come from the newest message.

`getThread`: `messages` are sent and received mail, oldest first, with full `bodyText`, `to`, `cc` and flags. `drafts` are the unsent drafts on the thread, oldest first.

`listLabels`: names to pass as `label` anywhere. State labels (inbox, unread, starred, sent, draft, trash, spam, important) are never listed. The sandbox returns the labels in use.

**From the web app:**

```ts
import { mailReaderFor } from "@app/db";
const reader = mailReaderFor(getDb(), account);          // account: MailAccount, from requireAccount()
const { threads, nextCursor } = await reader.listThreads({ view: "inbox", limit: 25 });
const thread = await reader.getThread(threads[0].threadId);
```

`mailReaderFor(db: Queryable, account: MailAccount, env = process.env): MailReader` returns an object that has the six read methods and nothing else, so it cannot change a mailbox. It throws for an unknown provider, and for a Composio account without `COMPOSIO_API_KEY` or `external_id`. `readOnly(provider)` in `@app/mail` is the wrapper it uses.

### Reversible writes (worker only)

```ts
addLabel(messageId, label)    removeLabel(messageId, label)
archive(messageId)            unarchive(messageId)
markRead(messageId)           markUnread(messageId)
star(messageId)               unstar(messageId)
// each: Promise<Inverse | null>
```

- Every write acts on **one message** and returns the inverse to store, or **null when nothing changed** (already archived, label already there). Null means there is nothing to undo.
- Each inverse is the opposite call on the same message: `archive` returns `{ op: "unarchive", messageId }`, and so on.
- To act on a conversation, apply the write to every message of `getThread(threadId).messages`. `requestMailboxOps` does this for you.

```ts
type MailOp = { op: "add_label" | "remove_label"; label: string } | { op: "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar" };
type Inverse =
  | { op: "add_label" | "remove_label"; messageId: string; label: string }
  | { op: "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar"; messageId: string }
  | { op: "delete_draft"; draftId: string };

applyMailOp(provider: MailProvider, messageId: string, op: MailOp): Promise<Inverse | null>   // dispatch to the method
inverseOf(messageId: string, op: MailOp): Inverse                                               // what the inverse would be
provider.applyInverse(inverse: Inverse): Promise<void>                                          // handles every member; twice changes nothing more
MAIL_OP_NAMES: readonly MailOpName[]                                                            // the eight names
```

### Drafts and sending (worker only)

```ts
saveDraft(input: SaveDraftInput): Promise<{ draftId: string; created: boolean; inverse: Inverse | null }>
deleteDraft(draftId: string): Promise<void>
sendDraft(draftId: string): Promise<{ messageId: string }>          // outbound, cannot be undone
createDraft(messageId: string, body: string): Promise<{ draftId: string; inverse: Inverse }>   // unchanged, for rule actions

type SaveDraftInput = { draftId?: string; threadId?: string; inReplyToMessageId?: string; to: string[]; cc?: string[]; subject: string; body: string };
```

- `saveDraft` without `draftId` creates a draft and returns `inverse: { op: "delete_draft", draftId }`. With `draftId` it replaces recipients, subject and body, returns `created: false` and `inverse: null` (the earlier text is not kept), and throws `DraftNotFound` when the draft is gone. `threadId` and `inReplyToMessageId` are ignored on an update.
- The thread is `threadId`, else the thread of `inReplyToMessageId`, else a new one. Recipients are exactly `to` and `cc`: a provider never adds or picks one. An empty `to` throws.
- `deleteDraft` is not an error when the draft is already gone, and never removes a sent message.
- `sendDraft` sends the draft as saved, to the recipients saved on it. It throws `DraftNotFound` when there is no such draft, so a second call cannot send twice. In the sandbox the draft becomes a sent message with the same id.

Web code never calls these. Use the commands in section 3.

### Composio adapter: status

Written from Composio's published Gmail tool reference (tool slugs and input parameters) and **not run against a live Composio project**. The reference describes every tool's output only as "data", so the response shapes are assumptions. Tests stub `fetch`: they show that requests use the documented slugs and argument names and that parsing matches the assumed shapes. Tools used: `GMAIL_LIST_THREADS` (verbose), `GMAIL_FETCH_MESSAGE_BY_THREAD_ID`, `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID`, `GMAIL_LIST_LABELS`, `GMAIL_CREATE_LABEL`, `GMAIL_ADD_LABEL_TO_EMAIL`, `GMAIL_CREATE_EMAIL_DRAFT`, `GMAIL_UPDATE_DRAFT`, `GMAIL_GET_DRAFT`, `GMAIL_LIST_DRAFTS`, `GMAIL_DELETE_DRAFT`, `GMAIL_SEND_DRAFT`.

Differences from the sandbox to keep in mind:
- A reversible write first reads the message's labels (one extra call) so it can return null when nothing changes. If that read reports no labels, the change is made and the inverse returned.
- On a threaded draft the caller's `subject` is not sent: per the reference, a subject on a threaded draft starts a new thread.
- `Draft.inReplyToMessageId` is always null. A thread's drafts are matched through `GMAIL_LIST_DRAFTS` (first 500 drafts).
- `archived` is a search for mail outside inbox, sent and drafts, then threads that still have an inbox message are dropped, so a page can be shorter than `limit`.

---

## 3. Things a person does by hand (`packages/db/src/mailbox.ts`, `apps/worker/src/features/mailbox.ts`)

These run without rule policy, because a signed-in person chose them. Every command takes `accountId` (from `requireAccount()`), every reader returns null for another account's row, and the worker uses only that account's provider, so ids from another mailbox are simply "not found". Everything is logged in `mailbox_batches` (and `mailbox_batch_items`). Each command returns at once; the worker does the work within moments.

### `requestMailboxOps`

```ts
requestMailboxOps(db: Db, input: { accountId: string; ops: MailboxOp[]; label?: string }):
  Promise<{ ok: true; batchId: string } | { ok: false; error: string }>

type MailboxOp = { op: MailOpName; label?: string } & ({ threadId: string } | { messageId: string });   // exactly one target
```

- Up to `MAX_MAILBOX_OPS` (500) operations, applied in order. `label` is required for `add_label` and `remove_label`. Invalid input is refused as a whole with a plain-English `error`; nothing is queued. The optional top-level `label` is a caption for lists.
- A `threadId` target applies the change to every sent and received message of the conversation; drafts on it are not touched.
- For each message really changed, the inverse is stored at once. An item whose messages all needed no change ends as `unchanged`.
- Failures are per item: the job retries (5 attempts with backoff), then marks what still fails as `failed` with its error and finishes the rest.
- Retry-safe: finished items are skipped and nothing is recorded twice. If an attempt stopped while one message was being changed, that message is assumed changed by the batch when the retry finds it already changed.

### `requestBatchUndo`

```ts
requestBatchUndo(db: Db, input: { accountId: string; batchId: string }): Promise<boolean>
```

True when the undo was queued. Only a batch of this account whose status is `done` qualifies. Every stored inverse is applied, newest change first; `unchanged` items are left alone. If part of the undo fails, the batch returns to `done` and can be undone again.

### `getMailboxBatch`, `listMailboxBatches`

```ts
getMailboxBatch(db: Queryable, accountId: string, batchId: string): Promise<MailboxBatchStatus | null>   // with items
listMailboxBatches(db: Queryable, accountId: string, limit = 10): Promise<MailboxBatchStatus[]>          // newest first, without items

type MailboxBatchStatus = {
  id: string; label: string | null;
  status: "queued" | "running" | "done" | "undoing" | "undone";
  total: number; processed: number; done: number; unchanged: number; failed: number; undone: number;
  undoable: boolean;                       // status is "done" and at least one item changed something
  createdAt: Date; finishedAt: Date | null; undoneAt: Date | null;
  items?: MailboxBatchItem[];
};
type MailboxBatchItem = {
  position: number; op: MailOpName; label: string | null; target: { kind: "thread" | "message"; id: string };
  status: "pending" | "working" | "done" | "unchanged" | "failed" | "undone";
  changed: number;                         // messages this item changed
  error: string | null;
};
```

```ts
const request = await requestMailboxOps(db, { accountId: account.id, ops: threadIds.map((threadId) => ({ op: "archive", threadId })) });
if (!request.ok) return NextResponse.json({ error: request.error }, { status: 400 });
// poll: (await getMailboxBatch(db, account.id, request.batchId))?.status === "done"
// undo: await requestBatchUndo(db, { accountId: account.id, batchId: request.batchId })
```

### Drafts: `requestSaveDraft`, `requestDeleteDraft`, `getDraftRequest`

```ts
requestSaveDraft(db: Db, input: { accountId: string; draft: SaveDraftInput }): Promise<{ ok: true; batchId: string } | { ok: false; error: string }>
requestDeleteDraft(db: Db, input: { accountId: string; draftId: string }): Promise<{ ok: true; batchId: string } | { ok: false; error: string }>
getDraftRequest(db: Queryable, accountId: string, batchId: string): Promise<DraftRequestStatus | null>

type DraftRequestStatus = {
  id: string; kind: "save_draft" | "delete_draft";
  status: "queued" | "working" | "done" | "failed";
  draftId: string | null;                  // for a new draft: null until the worker has created it
  created: boolean | null;                 // save only
  error: string | null; createdAt: Date; finishedAt: Date | null;
};
```

- `requestSaveDraft` checks the draft first: at least one recipient, every `to` and `cc` a bare address (no display names), at most 50 recipients, subject up to 1,000 characters, body up to 200,000.
- The draft's text is held in `mailbox_batches.draft_input` only until the job ends, then removed. `getDraftRequest` never returns it; read the draft with `mailReaderFor(...).getDraft(draftId)`.
- A new draft is created at most once: an interrupted or failed create ends as `failed`, so there is never a second copy. An update (`draft.draftId` set) is repeatable and is retried.
- `requestDeleteDraft` is refused while a send of that draft is queued or in flight. Deleting cannot be undone.

### `requestSendDraft`, `cancelSendDraft`, `getDraftSend`, `listDraftSends`

```ts
requestSendDraft(db: Db, input: { accountId: string; draftId: string; sendAfter?: Date }): Promise<{ ok: true; sendId: string } | { ok: false; error: string }>
cancelSendDraft(db: Queryable, input: { accountId: string; sendId: string }): Promise<boolean>
getDraftSend(db: Queryable, accountId: string, sendId: string): Promise<DraftSendStatus | null>
listDraftSends(db: Queryable, accountId: string, opts: { draftId?: string; limit?: number } = {}): Promise<DraftSendStatus[]>   // newest first, limit 20

type DraftSendStatus = {
  id: string; draftId: string;
  status: "queued" | "sending" | "sent" | "failed" | "unknown" | "cancelled";
  sendAfter: Date | null; messageId: string | null; error: string | null; createdAt: Date; finishedAt: Date | null;
};
```

- **At most once.** The request is marked `sending` before the provider is called. A run that finds it already `sending` marks it `unknown` ("check your Sent folder") and never sends. A send the provider refuses is `failed`. Neither is retried by the queue.
- One live send per draft: a second request is refused while one is `queued`, `sending` or `sent`. After `failed`, `unknown` or `cancelled`, asking again is a new request, and it takes the person to ask.
- `sendAfter` delays the send, at most `MAX_SEND_DELAY_MS` (24 hours) ahead. `cancelSendDraft` returns true only while the send is still `queued`.
- The command does not check that the draft exists. A missing draft, or one from another account, ends as `failed` with a "not found" error.
- No `decisions` or `actions_log` row is written.

```ts
const saved = await requestSaveDraft(db, { accountId: account.id, draft: { to: ["dana@acme.test"], subject: "Offer", body } });
// once getDraftRequest(...).status === "done":
const send = await requestSendDraft(db, { accountId: account.id, draftId, sendAfter: new Date(Date.now() + 10_000) });   // 10-second undo window
await cancelSendDraft(db, { accountId: account.id, sendId });                                                             // "Undo send"
```

Job types, if you need to find them in `jobs`: `MAILBOX_JOBS = { ops: "mailbox-ops", undo: "mailbox-ops-undo", saveDraft: "mailbox-save-draft", deleteDraft: "mailbox-delete-draft", sendDraft: "mailbox-send-draft" }`. Each payload carries `accountId`.

---

## 4. `registerDraftContext` (`apps/worker/src/hooks.ts`)

```ts
registerDraftContext(name: string, fn: DraftContextProvider | null): void

type DraftContextInput = { engine: Engine; account: MailAccount; message: Message };
type DraftContextProvider = (input: DraftContextInput) => Promise<string | null | undefined | void> | string | null | undefined | void;
```

- Call it at import time in your feature file under `apps/worker/src/features/`. The same name again replaces the earlier function; `null` removes it.
- Providers run in registration order, only when a rule's `draft_reply` action is about to be written (never for mail that needs no draft, never when the account is over its AI budget), in the pipeline and in test-lab dry runs.
- Each provider's text is trimmed, cut to 2,000 characters and placed under `[name]`; the sections are joined with a blank line and cut to 6,000 characters. Empty or missing text adds nothing; with no text at all, the model step receives `undefined`.
- A provider that throws is logged and skipped. It never blocks drafting.
- The combined text reaches `PlannerDeps.draftReply(message, guidance, context?)`. `packages/ai` puts it in a `<<<WRITING_CONTEXT … WRITING_CONTEXT>>>` block before the email block, with its fence markers neutralised; the email block neutralises its own, so neither can pass for the other.
- **Return only text from the user's own settings or the app.** It is shown to the model as trusted guidance. Never put received email text in it.
- It does not reach reply tracking's follow-up drafts (`draftFollowUp`).

```ts
registerDraftContext("writing-style", async ({ engine, account }) => {
  const [row] = await engine.db.query("select style from writing_styles where mail_account_id = $1", [account.id]);
  return row?.style;
});
```

---

## 5. Reprocessing (`packages/db/src/commands.ts`, `apps/worker/src/pipeline.ts`)

```ts
requestReprocess(db: Queryable, input: { accountId: string; messageId: string; requestId: string }): Promise<boolean>
reprocessJobKey(accountId, messageId, requestId)   // "msg:<accountId>:<messageId>:re:<requestId>"
REPROCESSABLE                                       // SQL condition on alias `d` (decisions)
```

- Allowed only while the email's decision is `no_match` or `skipped` **and has no actions at all**. `requestReprocess` returns false otherwise, when the email was never seen, and when this `requestId` is already queued for the email. Accepts a transaction.
- It queues a `process-message` job with `payload.reprocess = true` and a key that includes `requestId`: the same request twice is one job; a new `requestId` is a new request.
- The worker checks again under a row lock before writing. A decision that has any action is never planned twice: the job then behaves as a normal retry.
- The decision is replaced in place, in one transaction: same `id` and `created_at`, new rule, reason, status and actions, `reprocessed_at` set, `reprocess_count` plus one. Model usage is added to the usage already recorded.
- The owner's own sent mail is left as it is.
- `onMessage` hooks run again with `reprocessed: true`. Hooks must stay idempotent. (The senders hook updates the email's matched/archived figures; reply tracking ignores a message it has seen.)

```ts
await requestReprocess(db, { accountId: account.id, messageId, requestId: randomUUID() });
```

The test lab's "Apply to these emails" uses it: matched emails with a replaceable decision are queued with `requestId` = the run id, others under their normal key. Running it twice queues nothing more.

---

## 6. Bookkeeping changes you may read

- `actions_log.asked` (boolean) is true whenever policy said "ask", and stays true. `actions_log.ask_reason` keeps policy's reason for asking. `policy_reason` still becomes `"Approved by user"` or `"Rejected by user"` once a person decides (`APPROVED_REASON`, `REJECTED_REASON` in `@app/db`). Count "needed approval" with `a.asked`, not by matching text. `DetailAction` carries `asked` and `ask_reason`. Actions decided before this change have `asked = true` and `ask_reason = null`.
- `inbound_events.message_id` is filled at ingest. `reliability()` adds `eventsProcessed`, `eventsNotProcessed` and `eventsUntracked` (pushes stored before ids were recorded).
- `enqueue(db, { …, runAt?: Date })` delays a job.
- Reply tracking: an automatic reply (by its headers) no longer ends a "waiting on them" wait, and a follow-up draft works on a conversation the user started, addressed to `reply_threads.contact_email`.
- Migrations `090_wave2_foundation.sql` and `091_mailbox_batches.sql`.
