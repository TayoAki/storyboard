import { cleanFileName, cleanMediaType } from "@app/core";
import { ComposioGmailProvider, detailsOnly, SandboxMailProvider, type MailChangeOp, type MailDetailsReader, type OutgoingFile, type SandboxStore } from "@app/mail";
import type { Queryable } from "./db";
import { createSandboxStore as createMessageStore, toSandbox, type MailAccount } from "./repo";
import { sandboxThreadPaging } from "./sandbox-threads";

/**
 * The development mailbox in Postgres, with attachments and a history of
 * changes added to the plain message storage in repo.ts. This is the
 * `createSandboxStore` that @app/db exports (see index.ts).
 */
export function createSandboxStore(db: Queryable, accountId: string): SandboxStore {
  return {
    ...createMessageStore(db, accountId),
    ...sandboxThreadPaging(db, accountId, toSandbox),
    files: {
      async read(messageId, attachmentId) {
        const [row] = await db.query("select id, name, type, size, content from sandbox_attachments where mail_account_id = $1 and message_id = $2 and id = $3", [accountId, messageId, attachmentId]);
        return row ? { id: row.id, name: row.name, type: row.type, size: row.size, content: Buffer.from(row.content, "base64") } : null;
      },
      /** One statement, so a draft is never seen with half its files, and one that is being sent at this moment is not changed. */
      async setOnDraft(draftId, keep, add) {
        const rows = await db.query(
          `with draft as (select id from sandbox_messages where id = $1 and mail_account_id = $2 and kind = 'draft' for update),
             gone as (delete from sandbox_attachments a using draft where a.message_id = draft.id and $3::text[] is not null and not a.id = any($3::text[] || $4::text[]) returning 1),
             put as (insert into sandbox_attachments (message_id, id, mail_account_id, name, type, size, content)
               select draft.id, f.id, $2, f.name, f.type, f.size, f.content from draft, unnest($4::text[], $5::text[], $6::text[], $7::int[], $8::text[]) with ordinality as f(id, name, type, size, content, n) order by f.n
               on conflict do nothing returning 1)
           select id from draft`,
          [draftId, accountId, keep, ...columns(add)],
        );
        return rows.length > 0;
      },
      async copyToDraft(messageId, draftId) {
        await db.query(
          `insert into sandbox_attachments (message_id, id, mail_account_id, name, type, size, content)
           select d.id, a.id, $3, a.name, a.type, a.size, a.content from sandbox_attachments a join sandbox_messages d on d.id = $2 and d.mail_account_id = $3 and d.kind = 'draft'
           where a.message_id = $1 and a.mail_account_id = $3 order by a.place on conflict do nothing`,
          [messageId, draftId, accountId],
        );
      },
    },
    history: {
      async range() {
        const [row] = await db.query("select newest::text, oldest::text from sandbox_history_head where mail_account_id = $1", [accountId]);
        return row ?? { newest: "0", oldest: "0" };
      },
      async after(since, limit) {
        const rows = await db.query(
          "select position::text, message_id, thread_id, op, label, at from sandbox_history where mail_account_id = $1 and position > $2::bigint order by sandbox_history.position limit $3",
          [accountId, since, limit],
        );
        return rows.map((row) => ({ position: row.position, messageId: row.message_id, threadId: row.thread_id, op: row.op, ...(row.label === null ? {} : { label: row.label }), at: row.at }));
      },
    },
  };
}

const columns = (files: OutgoingFile[]) => [
  files.map((file) => file.id), files.map((file) => cleanFileName(file.name)), files.map((file) => cleanMediaType(file.type)), files.map((file) => file.content.length), files.map((file) => file.content.toString("base64")),
];

/** Put attachments on a message being delivered to the sandbox. Only for mail coming in: a draft's files go through `requestDraftFiles`. */
export async function attachToSandboxMessage(db: Queryable, accountId: string, messageId: string, files: OutgoingFile[]): Promise<void> {
  await db.query(
    `insert into sandbox_attachments (message_id, id, mail_account_id, name, type, size, content)
     select m.id, f.id, $2, f.name, f.type, f.size, f.content from sandbox_messages m, unnest($3::text[], $4::text[], $5::text[], $6::int[], $7::text[]) with ordinality as f(id, name, type, size, content, n)
     where m.id = $1 and m.mail_account_id = $2 order by f.n on conflict do nothing`,
    [messageId, accountId, ...columns(files)],
  );
}

/**
 * Sandbox only: do something as "the user in their own mail program". It
 * changes the mailbox directly, in one statement, and leaves no record in the
 * app's own tables, exactly as a click in Gmail would. Returns how many
 * messages changed, or null when the message is not in this mailbox.
 */
export async function actInSandboxMailbox(db: Queryable, accountId: string, input: { messageId: string; wholeThread?: boolean; op: MailChangeOp; label?: string }): Promise<number | null> {
  const label = input.label?.trim() ?? "";
  if ((input.op === "add_label" || input.op === "remove_label") && !label) return null;
  const [message] = await db.query("select thread_id from sandbox_messages where id = $1 and mail_account_id = $2 and kind <> 'draft'", [input.messageId, accountId]);
  if (!message) return null;
  const change: Record<MailChangeOp, { set: string; when: string }> = {
    add_label: { set: "labels = array_append(labels, $4)", when: "not $4 = any(labels)" },
    remove_label: { set: "labels = array_remove(labels, $4)", when: "$4 = any(labels)" },
    archive: { set: "archived = true", when: "not archived and $4 = ''" },
    unarchive: { set: "archived = false", when: "archived and $4 = ''" },
    mark_spam: { set: "spam = true", when: "not spam and $4 = ''" },
    unmark_spam: { set: "spam = false, archived = false", when: "spam and $4 = ''" },
  };
  const { set, when } = change[input.op];
  const rows = await db.query(
    `update sandbox_messages set ${set} where mail_account_id = $1 and kind <> 'draft' and (case when $3 then thread_id = $2 else id = $5 end) and ${when} returning id`,
    [accountId, message.thread_id, input.wholeThread ?? false, input.op.endsWith("_label") ? label : "", input.messageId],
  );
  return rows.length;
}

/** Sandbox only: throw the history away, as Gmail does after about a week, to try what the app does then. */
export async function forgetSandboxHistory(db: Queryable, accountId: string): Promise<void> {
  await db.query("delete from sandbox_history where mail_account_id = $1", [accountId]);
  // One more position is used up, so that a reader who was up to date is behind as well.
  await db.query(
    `insert into sandbox_history_head (mail_account_id, newest, oldest) values ($1, 2, 3)
     on conflict (mail_account_id) do update set newest = sandbox_history_head.newest + 2, oldest = sandbox_history_head.newest + 3`,
    [accountId],
  );
}

/** Reading attachments and history for a screen or a job, with nothing on it that could change the mailbox. */
export function mailDetailsFor(db: Queryable, account: MailAccount, env: Record<string, string | undefined> = process.env): MailDetailsReader {
  if (account.provider === "sandbox") return detailsOnly(new SandboxMailProvider(createSandboxStore(db, account.id), account.email));
  if (account.provider === "composio") {
    if (!env.COMPOSIO_API_KEY || !account.external_id) throw new Error("Composio is not configured for this account");
    return detailsOnly(new ComposioGmailProvider({ apiKey: env.COMPOSIO_API_KEY, userId: account.user_id, connectedAccountId: account.external_id, ownerEmail: account.email }));
  }
  throw new Error(`Unknown mail provider: ${account.provider}`);
}

/** Labels worth offering when trying things out in the sandbox: the ones rules add, and those already in use. */
export async function listLearnableLabels(db: Queryable, accountId: string): Promise<string[]> {
  const rows = await db.query<{ label: string }>(
    `select distinct label from (
       select x->'params'->>'label' as label from rules r, jsonb_array_elements(r.actions) x where r.mail_account_id = $1 and x->>'type' = 'label'
       union all select unnest(labels) from sandbox_messages where mail_account_id = $1) all_labels
     where label is not null and label <> '' order by label limit 100`,
    [accountId],
  );
  return rows.map((row) => row.label);
}
